import type {
	IDataObject, IExecuteFunctions, IHttpRequestMethods, IHttpRequestOptions, INodeExecutionData, INodeProperties, INodeType, INodeTypeDescription, JsonObject,
} from 'n8n-workflow';
import { NodeApiError, NodeOperationError } from 'n8n-workflow';

const EMIT: Record<string, string> = {
	boleta: 'boleta/emit/',
	creditNote: 'nota-credito/emit/',
	debitNote: 'nota-debito/emit/',
	factura: 'factura/emit/',
	facturaExenta: 'factura-exenta/emit/',
	guia: 'guia-despacho/emit/',
};
const show = (operation: string[], extra: IDataObject = {}) => ({ show: { operation, ...extra } }) as INodeProperties['displayOptions'];

export class SharkPos implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'SharkPOS',
		name: 'sharkPos',
		icon: 'file:sharkpos.svg',
		group: ['transform'],
		version: 1,
		subtitle: '={{$parameter["operation"]}}',
		description: 'Issue Chilean electronic invoices (boleta, factura) and read their SII status',
		defaults: { name: 'SharkPOS' },
		inputs: ['main'],
		outputs: ['main'],
		usableAsTool: true,
		credentials: [{ name: 'sharkPosApi', required: true }],
		properties: [
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				default: 'emit',
				options: [
					{ name: 'Download PDF', value: 'pdf', action: 'Download the PDF of a document' },
					{ name: 'Get Document', value: 'get', action: 'Get a document and its SII status' },
					{ name: 'Issue Document', value: 'emit', action: 'Issue a document' },
					{ name: 'List Documents', value: 'list', action: 'List issued documents' },
					{ name: 'Reconcile Bank Movements', value: 'reconcile', action: 'Match bank movements with invoices' },
					{ name: 'Validate RUT', value: 'taxpayer', action: 'Validate a RUT' },
				],
			},
			{
				displayName: 'Document',
				name: 'documentKind',
				type: 'options',
				default: 'boleta',
				displayOptions: show(['emit']),
				options: [
					{ name: 'Boleta (39, 41)', value: 'boleta' },
					{ name: 'Credit Note (61)', value: 'creditNote' },
					{ name: 'Debit Note (56)', value: 'debitNote' },
					{ name: 'Dispatch Guide (52)', value: 'guia' },
					{ name: 'Factura (33)', value: 'factura' },
					{ name: 'Factura Exenta (34)', value: 'facturaExenta' },
				],
			},
			{
				displayName: 'Body (JSON)',
				name: 'body',
				type: 'json',
				default: '{\n  "document_type": 39,\n  "amount_total": 3990,\n  "items": [{ "name": "Café", "qty": 1, "price": 3990 }]\n}',
				required: true,
				displayOptions: show(['emit']),
				description: 'Fields of the document. See <a href="https://api.sharkpos.cl/docs">the documentation</a>.',
			},
			{
				displayName: 'Idempotency Key',
				name: 'idempotencyKey',
				type: 'string',
				default: '',
				placeholder: 'e.g. order-1001',
				displayOptions: show(['emit']),
				description: 'The ID of your sale, 8 to 128 characters. Repeating it never issues a second document. If empty, retries of this execution are safe but running the workflow again issues a new document.',
			},
			{
				displayName: 'Only Validate',
				name: 'dryRun',
				type: 'boolean',
				default: false,
				displayOptions: show(['emit']),
				description: 'Whether to run every validation without issuing the document',
			},
			{ displayName: 'Document ID', name: 'dteId', type: 'string', default: '', required: true, displayOptions: show(['get', 'pdf']) },
			{
				displayName: 'PDF Of',
				name: 'pdfKind',
				type: 'options',
				default: 'boleta',
				displayOptions: show(['pdf']),
				options: [
					{ name: 'Boleta', value: 'boleta' },
					{ name: 'Factura, Note or Guide', value: 'b2b' },
				],
			},
			{ displayName: 'RUT', name: 'rut', type: 'string', default: '', required: true, placeholder: 'e.g. 76086428-5', displayOptions: show(['taxpayer']) },
			{ displayName: 'Return All', name: 'returnAll', type: 'boolean', default: false, displayOptions: show(['list']), description: 'Whether to return all results or only up to a given limit' },
			{ displayName: 'Limit', name: 'limit', type: 'number', default: 50, typeOptions: { minValue: 1 }, displayOptions: show(['list'], { returnAll: [false] }), description: 'Max number of results to return' },
			{
				displayName: 'Filters',
				name: 'filters',
				type: 'collection',
				placeholder: 'Add Filter',
				default: {},
				displayOptions: show(['list']),
				options: [
					{ displayName: 'Document Type', name: 'document_type', type: 'number', default: 39 },
					{ displayName: 'Period', name: 'period', type: 'string', default: '', placeholder: 'YYYY-MM' },
					{ displayName: 'Recipient RUT', name: 'receptor_rut', type: 'string', default: '' },
					{ displayName: 'Status', name: 'status', type: 'string', default: '' },
				],
			},
			{
				displayName: 'Movements (JSON)',
				name: 'movements',
				type: 'json',
				default: '[]',
				required: true,
				displayOptions: show(['reconcile']),
				description: 'List of {date, amount, description}. Positive amounts are credits.',
			},
		],
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const { baseUrl } = await this.getCredentials('sharkPosApi');
		const output: INodeExecutionData[] = [];

		const call = async (method: IHttpRequestMethods, path: string, options: Partial<IHttpRequestOptions> = {}) =>
			await this.helpers.httpRequestWithAuthentication.call(this, 'sharkPosApi', { method, url: `${baseUrl}/api/v1/dte/${path}`, json: true, ...options });

		const json = (name: string, index: number): unknown => {
			const value = this.getNodeParameter(name, index);
			if (typeof value !== 'string') return value;
			try {
				return JSON.parse(value);
			} catch {
				throw new NodeOperationError(this.getNode(), `"${name}" is not valid JSON`, { itemIndex: index });
			}
		};

		for (let index = 0; index < this.getInputData().length; index++) {
			const pairedItem = { item: index };
			try {
				const operation = this.getNodeParameter('operation', index) as string;
				if (operation === 'emit') {
					// Same execution, run and item, same key: n8n's "Retry On Fail" never issues the sale twice. The run tells
					// apart the rounds of a loop, where every item has the same index.
					const run = this.getWorkflowDataProxy(index).$runIndex;
					const key = (this.getNodeParameter('idempotencyKey', index) as string) || `n8n-${this.getExecutionId()}-${this.getNode().id}-${run}-${index}`;
					const kind = this.getNodeParameter('documentKind', index) as string;
					const found = await call('POST', EMIT[kind], {
						body: json('body', index) as IDataObject,
						headers: { 'Idempotency-Key': key },
						qs: this.getNodeParameter('dryRun', index) ? { dry_run: 'true' } : {},
					});
					output.push({ json: found, pairedItem });
				} else if (operation === 'get') {
					output.push({ json: await call('GET', `documents/${encodeURIComponent(this.getNodeParameter('dteId', index) as string)}/`), pairedItem });
				} else if (operation === 'pdf') {
					const id = encodeURIComponent(this.getNodeParameter('dteId', index) as string);
					const file = await call('GET', `${this.getNodeParameter('pdfKind', index)}/${id}/pdf/`, { json: false, encoding: 'arraybuffer' });
					output.push({ json: { dte_id: id }, binary: { data: await this.helpers.prepareBinaryData(Buffer.from(file), `${id}.pdf`, 'application/pdf') }, pairedItem });
				} else if (operation === 'taxpayer') {
					output.push({ json: await call('GET', `taxpayers/${encodeURIComponent(this.getNodeParameter('rut', index) as string)}/`), pairedItem });
				} else if (operation === 'reconcile') {
					const found = await call('POST', 'bank/reconcile/', { body: { movements: json('movements', index) } as IDataObject });
					for (const movement of found.movements as IDataObject[]) output.push({ json: movement, pairedItem });
				} else {
					const all = this.getNodeParameter('returnAll', index) as boolean;
					let left = all ? Infinity : (this.getNodeParameter('limit', index) as number);
					let cursor: string | undefined;
					do {
						const qs: IDataObject = { ...(this.getNodeParameter('filters', index) as IDataObject), limit: Math.min(left, 500) };
						if (cursor) qs.cursor = cursor;
						const page = await call('GET', 'documents/', { qs });
						for (const document of page.documents as IDataObject[]) output.push({ json: document, pairedItem });
						left -= page.documents.length;
						cursor = page.has_more ? page.next_cursor : undefined;
					} while (cursor && left > 0);
				}
			} catch (error) {
				if (this.continueOnFail()) {
					output.push({ json: { error: (error as Error).message }, pairedItem });
					continue;
				}
				if (error instanceof NodeOperationError) throw error;
				throw new NodeApiError(this.getNode(), error as JsonObject, { itemIndex: index });
			}
		}
		return [output];
	}
}
