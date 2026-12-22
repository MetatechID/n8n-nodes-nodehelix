const assert = require('node:assert/strict');
const { test } = require('node:test');
const workflow = require('n8n-workflow');

// Polling waits 10 seconds between checks; the tests don't.
Object.defineProperty(workflow, 'sleep', { value: async () => {}, configurable: true });
const { NodeHelix } = require('../dist/nodes/NodeHelix/NodeHelix.node.js');
const { modelKind } = require('../dist/nodes/shared.js');

function run(params, replies, { continueOnFail = false } = {}) {
	const calls = [];
	const context = {
		getInputData: () => [{ json: {} }],
		getNode: () => ({ name: 'NodeHelix', type: 'nodeHelix', typeVersion: 1, parameters: {} }),
		getNodeParameter: (name, _i, fallback) => (name in params ? params[name] : fallback),
		continueOnFail: () => continueOnFail,
		helpers: {
			async httpRequestWithAuthentication(credential, options) {
				assert.equal(credential, 'nodeHelixApi');
				calls.push(options);
				const reply = replies.shift();
				if (reply instanceof Error) throw reply;
				return reply;
			},
			httpRequest: async () => new ArrayBuffer(4),
			prepareBinaryData: async (data, fileName) => ({ fileName, size: data.length }),
		},
	};
	return { calls, result: new NodeHelix().execute.call(context) };
}

const httpError = (status, detail) =>
	Object.assign(new Error(`Request failed with status code ${status}`), {
		httpCode: String(status),
		response: { status, data: { detail } },
	});

const VIDEO = {
	resource: 'video', operation: 'generate', videoModel: 'seedance-2.0-mini', prompt: 'a cat', duration: 5,
	resolution: '720p', aspectRatio: '9:16', waitForVideo: true, downloadFile: true, videoOptions: {},
};

test('sorts models into chat, image and video', () => {
	assert.deepEqual(
		['deepseek-v4.1-flash', 'hy4', 'seed-2.0-lite', 'seedream-4.0', 'seedance-2.6'].map(modelKind),
		['chat', 'chat', 'chat', 'image', 'video'],
	);
});

test('messages a model', async () => {
	const { calls, result } = run(
		{ resource: 'text', operation: 'message', chatModel: 'm', message: 'hi', chatOptions: { systemMessage: 'be brief', temperature: 0 } },
		[{ model: 'm', usage: {}, choices: [{ message: { content: 'hello' }, finish_reason: 'stop' }] }],
	);
	const [[item]] = await result;
	assert.equal(item.json.text, 'hello');
	assert.deepEqual(calls[0].body.messages.map((m) => m.role), ['system', 'user']);
	assert.equal(calls[0].body.max_tokens, 4096);
	assert.equal(calls[0].body.temperature, 0);
});

test('returns one item with a file per image, and sends source images', async () => {
	const { calls, result } = run(
		{ resource: 'image', operation: 'generate', imageModel: 'i', prompt: 'p', size: '1024x1024', numberOfImages: 2, downloadFile: true, imageOptions: { sourceImageUrls: 'https://a/1.jpg, https://a/2.jpg' } },
		[{ data: [{ url: 'https://x/1' }, { url: 'https://x/2' }] }],
	);
	const [items] = await result;
	assert.deepEqual(items.map((i) => i.binary.data.fileName), ['image-1.jpg', 'image-2.jpg']);
	assert.deepEqual(calls[0].body.image, ['https://a/1.jpg', 'https://a/2.jpg']);
});

test('waits for a video, through a rate limit and an outage, and submits it only once', async () => {
	const { calls, result } = run(VIDEO, [
		{ id: 'j1', status: 'queued' }, httpError(429), httpError(502), { id: 'j1', status: 'running' },
		{ id: 'j1', status: 'succeeded', video_url: 'https://x/v.mp4' },
	]);
	const [[item]] = await result;
	assert.equal(item.json.videoUrl, 'https://x/v.mp4');
	assert.equal(item.binary.data.fileName, 'j1.mp4');
	assert.equal(calls.filter((c) => c.method === 'POST').length, 1);
});

test('gives the job ID when it stops waiting, so the paid video is not lost', async () => {
	const { result } = run({ ...VIDEO, videoOptions: { maxWaitMinutes: 0 } }, [{ id: 'j2', status: 'queued' }]);
	await assert.rejects(result, (error) => /j2/.test(error.message) && /Get/.test(error.description));
});

test('explains a video that was not made', async () => {
	const { result } = run(VIDEO, [{ id: 'j3', status: 'queued' }, { id: 'j3', status: 'failed', error_message: 'Blocked prompt' }]);
	await assert.rejects(result, /Blocked prompt/);
});

test('stops polling when the key stops working', async () => {
	const { calls, result } = run(VIDEO, [{ id: 'j4', status: 'queued' }, httpError(401, 'Invalid API key')]);
	await assert.rejects(result, (error) => error.httpCode === '401');
	assert.equal(calls.length, 2);
});

test('returns the job without waiting when asked', async () => {
	const { calls, result } = run({ ...VIDEO, waitForVideo: false }, [{ id: 'j5', status: 'queued' }]);
	const [[item]] = await result;
	assert.deepEqual([item.json.jobId, item.json.videoUrl, item.binary, calls.length], ['j5', null, undefined, 1]);
});

test('gets an earlier video', async () => {
	const { calls, result } = run(
		{ resource: 'video', operation: 'get', jobId: ' j6 ', downloadFile: false },
		[{ id: 'j6', status: 'succeeded', video_url: 'https://x/v.mp4' }],
	);
	assert.equal((await result)[0][0].json.status, 'succeeded');
	assert.equal(calls[0].url, '/videos/generations/j6');
});

test('passes the message on when the workflow continues after an error', async () => {
	const { result } = run(VIDEO, [httpError(402, 'Balance too low')], { continueOnFail: true });
	assert.ok((await result)[0][0].json.error);
});
