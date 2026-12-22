import type {
	IAuthenticateGeneric,
	ICredentialTestRequest,
	ICredentialType,
	Icon,
	INodeProperties,
} from 'n8n-workflow';

export class NodeHelixApi implements ICredentialType {
	name = 'nodeHelixApi';

	displayName = 'NodeHelix API';

	icon: Icon = { light: 'file:../icons/nodehelix.svg', dark: 'file:../icons/nodehelix.dark.svg' };

	documentationUrl = 'https://nodehelix.io/docs';

	properties: INodeProperties[] = [
		{
			displayName: 'API Key',
			name: 'apiKey',
			type: 'string',
			typeOptions: { password: true },
			required: true,
			default: '',
			placeholder: 'nh_sk_...',
			description: 'Create a key in the NodeHelix dashboard under AI Studio, then paste it here',
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: { headers: { Authorization: '=Bearer {{$credentials.apiKey}}' } },
	};

	// "/models" is public, so only "/key" can tell a working key from a wrong one.
	test: ICredentialTestRequest = {
		request: { baseURL: 'https://nodehelix.io/api/v1', url: '/key' },
	};
}
