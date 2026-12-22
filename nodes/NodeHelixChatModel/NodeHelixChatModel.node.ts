import { supplyModel } from '@n8n/ai-node-sdk';
import type {
	ILoadOptionsFunctions,
	INodeType,
	INodeTypeDescription,
	ISupplyDataFunctions,
} from 'n8n-workflow';
import { NodeConnectionTypes } from 'n8n-workflow';
import { BASE_URL, loadModels } from '../shared';

type ModelOptions = { maxTokens?: number; temperature?: number };

export class NodeHelixChatModel implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'NodeHelix Chat Model',
		name: 'nodeHelixChatModel',
		icon: { light: 'file:../../icons/nodehelix.svg', dark: 'file:../../icons/nodehelix.dark.svg' },
		group: ['transform'],
		version: [1],
		subtitle: '={{$parameter["model"]}}',
		description: 'Use DeepSeek, GLM and Seed chat models from NodeHelix in AI agents and chains',
		defaults: { name: 'NodeHelix Chat Model' },
		codex: {
			categories: ['AI'],
			subcategories: {
				AI: ['Language Models', 'Root Nodes'],
				'Language Models': ['Chat Models (Recommended)'],
			},
			resources: { primaryDocumentation: [{ url: 'https://nodehelix.io/docs' }] },
			alias: ['deepseek', 'glm', 'llm', 'openai compatible'],
		},
		inputs: [],
		outputs: [NodeConnectionTypes.AiLanguageModel],
		outputNames: ['Model'],
		credentials: [{ name: 'nodeHelixApi', required: true }],
		properties: [
			{
				displayName: 'Model Name or ID',
				name: 'model',
				required: true,
				type: 'options',
				typeOptions: { loadOptionsMethod: 'getChatModels' },
				default: 'deepseek-v4.1-flash',
				description:
					'The model that writes the answer. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
			},
			{
				displayName: 'Options',
				name: 'options',
				placeholder: 'Add Option',
				type: 'collection',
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
				],
			},
		],
	};

	methods = {
		loadOptions: {
			async getChatModels(this: ILoadOptionsFunctions) {
				return await loadModels(this, 'chat');
			},
		},
	};

	async supplyData(this: ISupplyDataFunctions, itemIndex: number) {
		const { apiKey } = await this.getCredentials<{ apiKey: string }>('nodeHelixApi');
		const options = this.getNodeParameter('options', itemIndex, {}) as ModelOptions;

		return supplyModel(this, {
			type: 'openai',
			baseUrl: BASE_URL,
			apiKey,
			model: this.getNodeParameter('model', itemIndex) as string,
			// Always sent: without it NodeHelix stops at its short default answer length.
			maxTokens: options.maxTokens ?? 4096,
			temperature: options.temperature,
		});
	}
}
