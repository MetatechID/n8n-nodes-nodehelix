import type { ILoadOptionsFunctions, INodePropertyOptions } from 'n8n-workflow';

export const BASE_URL = 'https://nodehelix.io/api/v1';

export type ModelKind = 'chat' | 'image' | 'video';

export function modelKind(id: string): ModelKind {
	if (id.startsWith('seedance')) return 'video';
	if (id.startsWith('seedream')) return 'image';
	return 'chat';
}

/** The models that can be called now, so a new model needs no new version of this package. */
export async function loadModels(
	context: ILoadOptionsFunctions,
	kind: ModelKind,
): Promise<INodePropertyOptions[]> {
	const response = (await context.helpers.httpRequest({
		url: `${BASE_URL}/models`,
		json: true,
	})) as { data: Array<{ id: string }> };
	return response.data
		.filter(({ id }) => modelKind(id) === kind)
		.map(({ id }) => ({ name: id, value: id }));
}
