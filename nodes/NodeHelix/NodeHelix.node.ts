import type {
	IDataObject,
	IExecuteFunctions,
	IHttpRequestOptions,
	ILoadOptionsFunctions,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError, NodeConnectionTypes, NodeOperationError, sleep } from 'n8n-workflow';
import { BASE_URL, loadModels } from '../shared';

const POLL_SECONDS = 10;

interface VideoJob extends IDataObject {
	id: string;
	status: 'queued' | 'running' | 'succeeded' | 'failed';
	video_url?: string | null;
	error_message?: string | null;
}

async function call(
	context: IExecuteFunctions,
	itemIndex: number,
	options: Partial<IHttpRequestOptions> & { url: string },
): Promise<IDataObject> {
	try {
		return (await context.helpers.httpRequestWithAuthentication.call(context, 'nodeHelixApi', {
			baseURL: BASE_URL,
			json: true,
			...options,
		})) as IDataObject;
	} catch (error) {
		throw new NodeApiError(context.getNode(), error as JsonObject, { itemIndex });
	}
}

async function download(context: IExecuteFunctions, url: string, fileName: string) {
	const file = (await context.helpers.httpRequest({
		url,
		encoding: 'arraybuffer',
	})) as ArrayBuffer;
	return await context.helpers.prepareBinaryData(Buffer.from(file), fileName);
}

async function messageModel(
	context: IExecuteFunctions,
	itemIndex: number,
): Promise<INodeExecutionData[]> {
	const options = context.getNodeParameter('chatOptions', itemIndex, {}) as {
		maxTokens?: number;
		systemMessage?: string;
		temperature?: number;
	};
	const messages: IDataObject[] = [];
	if (options.systemMessage) messages.push({ role: 'system', content: options.systemMessage });
	messages.push({
		role: 'user',
		content: context.getNodeParameter('message', itemIndex) as string,
	});

	const body: IDataObject = {
		model: context.getNodeParameter('chatModel', itemIndex) as string,
		messages,
		max_tokens: options.maxTokens ?? 4096,
	};
	if (options.temperature !== undefined) body.temperature = options.temperature;

	const response = await call(context, itemIndex, {
		method: 'POST',
		url: '/chat/completions',
		body,
	});
	const choice = (
		response.choices as Array<{ message: { content: string }; finish_reason: string }>
	)[0];
	return [
		{
			json: {
				text: choice.message.content,
				finishReason: choice.finish_reason,
				model: response.model,
				usage: response.usage,
			},
			pairedItem: { item: itemIndex },
		},
	];
}

async function generateImage(
	context: IExecuteFunctions,
	itemIndex: number,
): Promise<INodeExecutionData[]> {
	const options = context.getNodeParameter('imageOptions', itemIndex, {}) as {
		sourceImageUrls?: string;
	};
	const sources = (options.sourceImageUrls ?? '')
		.split(',')
		.map((url) => url.trim())
		.filter(Boolean);
	const body: IDataObject = {
		model: context.getNodeParameter('imageModel', itemIndex) as string,
		prompt: context.getNodeParameter('prompt', itemIndex) as string,
		size: context.getNodeParameter('size', itemIndex) as string,
		n: context.getNodeParameter('numberOfImages', itemIndex) as number,
		response_format: 'url',
	};
	if (sources.length) body.image = sources;

	const response = await call(context, itemIndex, {
		method: 'POST',
		url: '/images/generations',
		body,
		timeout: 300_000,
	});
	const withFile = context.getNodeParameter('downloadFile', itemIndex) as boolean;
	const items: INodeExecutionData[] = [];
	for (const [index, image] of (response.data as Array<{ url: string }>).entries()) {
		const item: INodeExecutionData = {
			json: { imageUrl: image.url, model: body.model },
			pairedItem: { item: itemIndex },
		};
		if (withFile)
			item.binary = { data: await download(context, image.url, `image-${index + 1}.jpg`) };
		items.push(item);
	}
	return items;
}

async function videoItem(
	context: IExecuteFunctions,
	itemIndex: number,
	job: VideoJob,
): Promise<INodeExecutionData[]> {
	const item: INodeExecutionData = {
		json: {
			jobId: job.id,
			status: job.status,
			videoUrl: job.video_url ?? null,
			model: job.model,
			resolution: job.resolution,
			durationSeconds: job.duration_seconds,
			errorMessage: job.error_message ?? null,
		},
		pairedItem: { item: itemIndex },
	};
	if (job.video_url && (context.getNodeParameter('downloadFile', itemIndex) as boolean)) {
		item.binary = { data: await download(context, job.video_url, `${job.id}.mp4`) };
	}
	return [item];
}

async function getVideo(context: IExecuteFunctions, itemIndex: number, jobId: string) {
	return (await call(context, itemIndex, {
		url: `/videos/generations/${encodeURIComponent(jobId)}`,
	})) as VideoJob;
}

async function generateVideo(
	context: IExecuteFunctions,
	itemIndex: number,
): Promise<INodeExecutionData[]> {
	const options = context.getNodeParameter('videoOptions', itemIndex, {}) as {
		firstFrameUrl?: string;
		generateAudio?: boolean;
		lastFrameUrl?: string;
		maxWaitMinutes?: number;
	};
	const body: IDataObject = {
		model: context.getNodeParameter('videoModel', itemIndex) as string,
		prompt: context.getNodeParameter('prompt', itemIndex) as string,
		duration_seconds: context.getNodeParameter('duration', itemIndex) as number,
		resolution: context.getNodeParameter('resolution', itemIndex) as string,
		aspect_ratio: context.getNodeParameter('aspectRatio', itemIndex) as string,
	};
	if (options.firstFrameUrl) body.image_url = options.firstFrameUrl;
	if (options.lastFrameUrl) body.last_frame_url = options.lastFrameUrl;
	if (options.generateAudio !== undefined) body.generate_audio = options.generateAudio;

	let job = (await call(context, itemIndex, {
		method: 'POST',
		url: '/videos/generations',
		body,
	})) as VideoJob;
	if (!(context.getNodeParameter('waitForVideo', itemIndex) as boolean)) {
		return await videoItem(context, itemIndex, job);
	}

	const { id } = job;
	const resume = `Use the "Get" operation with job ID ${id} to fetch it. Running this step again would make and charge a new video.`;
	const deadline = Date.now() + (options.maxWaitMinutes ?? 15) * 60_000;
	while (job.status === 'queued' || job.status === 'running') {
		if (Date.now() >= deadline) {
			throw new NodeOperationError(context.getNode(), `Video ${id} is still being made`, {
				itemIndex,
				description: resume,
			});
		}
		await sleep(POLL_SECONDS * 1000);
		try {
			job = await getVideo(context, itemIndex, id);
		} catch (error) {
			// The video is paid for and still running: keep asking through a brief outage or rate limit.
			const code = Number((error as NodeApiError).httpCode);
			if (code >= 400 && code < 500 && code !== 429) {
				throw new NodeApiError(context.getNode(), error as JsonObject, { itemIndex });
			}
		}
	}
	if (job.status === 'failed') {
		throw new NodeOperationError(
			context.getNode(),
			job.error_message || `Video ${id} was not made`,
			{
				itemIndex,
				description:
					'Videos that are not made are refunded automatically. Try another prompt or model.',
			},
		);
	}
	return await videoItem(context, itemIndex, job);
}

export class NodeHelix implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'NodeHelix',
		name: 'nodeHelix',
		icon: { light: 'file:../../icons/nodehelix.svg', dark: 'file:../../icons/nodehelix.dark.svg' },
		group: ['transform'],
		version: [1],
		subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
		description: 'Write text, make images and make videos with DeepSeek, Seedream and Seedance',
		defaults: { name: 'NodeHelix' },
		usableAsTool: true,
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'nodeHelixApi', required: true }],
		properties: [
			{
				displayName: 'Resource',
				name: 'resource',
				type: 'options',
				noDataExpression: true,
				options: [
					{ name: 'Image', value: 'image' },
					{ name: 'Text', value: 'text' },
					{ name: 'Video', value: 'video' },
				],
				default: 'text',
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['text'] } },
				options: [
					{
						name: 'Message a Model',
						value: 'message',
						action: 'Message a model',
						description: 'Send a message and get the answer',
					},
				],
				default: 'message',
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['image'] } },
				options: [
					{
						name: 'Generate',
						value: 'generate',
						action: 'Generate an image',
						description: 'Make an image from a prompt, or change images you already have',
					},
				],
				default: 'generate',
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['video'] } },
				options: [
					{
						name: 'Generate',
						value: 'generate',
						action: 'Generate a video',
						description: 'Make a video from a prompt or a first-frame image',
					},
					{
						name: 'Get',
						value: 'get',
						action: 'Get a video',
						description: 'Get the status and link of a video that was started earlier',
					},
				],
				default: 'generate',
			},

			// Text
			{
				displayName: 'Model Name or ID',
				name: 'chatModel',
				required: true,
				type: 'options',
				typeOptions: { loadOptionsMethod: 'getChatModels' },
				displayOptions: { show: { resource: ['text'] } },
				default: 'deepseek-v4.1-flash',
				description:
					'The model that writes the answer. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
			},
			{
				displayName: 'Message',
				name: 'message',
				type: 'string',
				typeOptions: { rows: 4 },
				required: true,
				displayOptions: { show: { resource: ['text'] } },
				default: '',
				placeholder: 'e.g. Write a caption for this product',
			},
			{
				displayName: 'Options',
				name: 'chatOptions',
				type: 'collection',
				placeholder: 'Add Option',
				displayOptions: { show: { resource: ['text'] } },
				default: {},
				options: [
					{
						displayName: 'Maximum Number of Tokens',
						name: 'maxTokens',
						type: 'number',
						typeOptions: { minValue: 1 },
						default: 4096,
						description: 'The longest answer the model may write, in tokens',
					},
					{
						displayName: 'Sampling Temperature',
						name: 'temperature',
						type: 'number',
						typeOptions: { minValue: 0, maxValue: 2, numberPrecision: 1 },
						default: 0.7,
						description:
							'Lower values give more predictable answers, higher values more varied ones',
					},
					{
						displayName: 'System Message',
						name: 'systemMessage',
						type: 'string',
						typeOptions: { rows: 3 },
						default: '',
						description: 'Instructions the model follows for every message',
					},
				],
			},

			// Image and video
			{
				displayName: 'Model Name or ID',
				name: 'imageModel',
				required: true,
				type: 'options',
				typeOptions: { loadOptionsMethod: 'getImageModels' },
				displayOptions: { show: { resource: ['image'] } },
				default: 'seedream-5.0-flash',
				description:
					'The model that makes the image. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
			},
			{
				displayName: 'Model Name or ID',
				name: 'videoModel',
				required: true,
				type: 'options',
				typeOptions: { loadOptionsMethod: 'getVideoModels' },
				displayOptions: { show: { resource: ['video'], operation: ['generate'] } },
				default: 'seedance-2.0-mini',
				description:
					'The model that makes the video. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
			},
			{
				displayName: 'Prompt',
				name: 'prompt',
				type: 'string',
				typeOptions: { rows: 4 },
				required: true,
				displayOptions: { show: { resource: ['image', 'video'], operation: ['generate'] } },
				default: '',
				placeholder: 'e.g. A bowl of ramen on a wooden table, soft morning light',
			},
			{
				displayName: 'Size',
				name: 'size',
				required: true,
				type: 'options',
				displayOptions: { show: { resource: ['image'] } },
				options: [
					{ name: 'Landscape (1920x1080)', value: '1920x1080' },
					{ name: 'Large Square (2048x2048)', value: '2048x2048' },
					{ name: 'Portrait (1080x1920)', value: '1080x1920' },
					{ name: 'Square (1024x1024)', value: '1024x1024' },
				],
				default: '1024x1024',
				description: 'Sizes above 1024x1024 may cost more. See nodehelix.io/pricing.',
			},
			{
				displayName: 'Number of Images',
				name: 'numberOfImages',
				required: true,
				type: 'number',
				typeOptions: { minValue: 1, maxValue: 4 },
				displayOptions: { show: { resource: ['image'] } },
				default: 1,
				description: 'How many images to make. Each one is charged.',
			},
			{
				displayName: 'Duration (Seconds)',
				name: 'duration',
				required: true,
				type: 'number',
				typeOptions: { minValue: 3, maxValue: 30 },
				displayOptions: { show: { resource: ['video'], operation: ['generate'] } },
				default: 5,
				description:
					'Videos are charged per second. Each model has its own shortest and longest length.',
			},
			{
				displayName: 'Resolution',
				name: 'resolution',
				required: true,
				type: 'options',
				displayOptions: { show: { resource: ['video'], operation: ['generate'] } },
				options: [
					{ name: '1080p', value: '1080p' },
					{ name: '480p', value: '480p' },
					{ name: '720p', value: '720p' },
				],
				default: '720p',
				description: 'Not every model offers every resolution. See nodehelix.io/pricing.',
			},
			{
				displayName: 'Aspect Ratio',
				name: 'aspectRatio',
				required: true,
				type: 'options',
				displayOptions: { show: { resource: ['video'], operation: ['generate'] } },
				options: [
					{ name: 'Landscape (16:9)', value: '16:9' },
					{ name: 'Portrait (9:16)', value: '9:16' },
					{ name: 'Square (1:1)', value: '1:1' },
				],
				default: '16:9',
			},
			{
				displayName: 'Wait for the Video',
				name: 'waitForVideo',
				required: true,
				type: 'boolean',
				displayOptions: { show: { resource: ['video'], operation: ['generate'] } },
				default: true,
				description:
					'Whether to wait until the video is ready. If off, you get a job ID to use with the Get operation.',
			},
			{
				displayName: 'Job ID',
				name: 'jobId',
				type: 'string',
				required: true,
				displayOptions: { show: { resource: ['video'], operation: ['get'] } },
				default: '',
				description: 'The job ID that the Generate operation returned',
			},
			{
				displayName: 'Download File',
				name: 'downloadFile',
				required: true,
				type: 'boolean',
				displayOptions: { show: { resource: ['image', 'video'] } },
				default: true,
				description:
					'Whether to add the finished file to the output, ready for the next node to upload or post',
			},
			{
				displayName: 'Options',
				name: 'imageOptions',
				type: 'collection',
				placeholder: 'Add Option',
				displayOptions: { show: { resource: ['image'] } },
				default: {},
				options: [
					{
						displayName: 'Source Image URLs',
						name: 'sourceImageUrls',
						type: 'string',
						default: '',
						placeholder: 'e.g. https://example.com/photo.jpg',
						description: 'Images to change or combine, separated by commas',
					},
				],
			},
			{
				displayName: 'Options',
				name: 'videoOptions',
				type: 'collection',
				placeholder: 'Add Option',
				displayOptions: { show: { resource: ['video'], operation: ['generate'] } },
				default: {},
				options: [
					{
						displayName: 'First Frame Image URL',
						name: 'firstFrameUrl',
						type: 'string',
						default: '',
						description: 'Start the video from this image',
					},
					{
						displayName: 'Generate Audio',
						name: 'generateAudio',
						type: 'boolean',
						default: true,
						description: 'Whether to make sound with the video, on models that can',
					},
					{
						displayName: 'Last Frame Image URL',
						name: 'lastFrameUrl',
						type: 'string',
						default: '',
						description: 'End the video on this image',
					},
					{
						displayName: 'Maximum Wait (Minutes)',
						name: 'maxWaitMinutes',
						type: 'number',
						typeOptions: { minValue: 1 },
						default: 15,
						description: 'How long to wait for the video before stopping this step',
					},
				],
			},
		],
	};

	methods = {
		loadOptions: {
			async getChatModels(this: ILoadOptionsFunctions) {
				return await loadModels(this, 'chat');
			},
			async getImageModels(this: ILoadOptionsFunctions) {
				return await loadModels(this, 'image');
			},
			async getVideoModels(this: ILoadOptionsFunctions) {
				return await loadModels(this, 'video');
			},
		},
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const output: INodeExecutionData[] = [];
		for (let i = 0; i < this.getInputData().length; i++) {
			try {
				const resource = this.getNodeParameter('resource', i) as string;
				const operation = this.getNodeParameter('operation', i) as string;
				if (resource === 'text') output.push(...(await messageModel(this, i)));
				else if (resource === 'image') output.push(...(await generateImage(this, i)));
				else if (operation === 'generate') output.push(...(await generateVideo(this, i)));
				else {
					const jobId = (this.getNodeParameter('jobId', i) as string).trim();
					output.push(...(await videoItem(this, i, await getVideo(this, i, jobId))));
				}
			} catch (error) {
				if (!this.continueOnFail()) {
					// Hands back the same API error, with its status code and the server's explanation.
					if (error instanceof NodeApiError)
						throw new NodeApiError(this.getNode(), error as unknown as JsonObject);
					throw new NodeOperationError(this.getNode(), error as Error, { itemIndex: i });
				}
				output.push({ json: { error: (error as Error).message }, pairedItem: { item: i } });
			}
		}
		return [output];
	}
}
