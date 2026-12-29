import type { IAuthenticateGeneric, ICredentialTestRequest, ICredentialType, INodeProperties } from 'n8n-workflow';

export class SharkPosApi implements ICredentialType {
	name = 'sharkPosApi';
	displayName = 'SharkPOS API';
	documentationUrl = 'https://api.sharkpos.cl/docs';
	properties: INodeProperties[] = [
		{ displayName: 'API Key', name: 'apiKey', type: 'string', typeOptions: { password: true }, default: '', required: true },
		{
			displayName: 'Environment',
			name: 'baseUrl',
			type: 'options',
			default: 'https://sandbox.sharkpos.cl',
			description: 'Production issues real tax documents before the SII',
			options: [
				{ name: 'Production', value: 'https://api.sharkpos.cl' },
				{ name: 'Sandbox', value: 'https://sandbox.sharkpos.cl' },
			],
		},
	];
	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: { headers: { Authorization: '=Bearer {{$credentials.apiKey}}' } },
	};
	test: ICredentialTestRequest = { request: { baseURL: '={{$credentials.baseUrl}}', url: '/api/v1/dte/account/' } };
}
