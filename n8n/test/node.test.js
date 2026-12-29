const { test } = require("node:test");
const assert = require("node:assert/strict");
const { SharkPos } = require("../dist/nodes/SharkPos/SharkPos.node.js");
const { SharkPosApi } = require("../dist/credentials/SharkPosApi.credentials.js");

function run(params, answers, { items = 1, soft = false, round = 0 } = {}) {
	const calls = [];
	const context = {
		getCredentials: async () => ({ apiKey: "k", baseUrl: "https://sandbox.sharkpos.cl" }),
		getInputData: () => Array(items).fill({ json: {} }),
		getNodeParameter: (name) => params[name],
		getWorkflowDataProxy: () => ({ $runIndex: round }),
		getExecutionId: () => "77", getNode: () => ({ id: "n1", name: "SharkPOS", type: "x", typeVersion: 1, position: [0, 0], parameters: {} }),
		continueOnFail: () => soft,
		helpers: {
			httpRequestWithAuthentication: async function (credential, options) {
				calls.push({ credential, ...options });
				const answer = answers.length > 1 ? answers.shift() : answers[0];
				if (answer instanceof Error) throw answer;
				return answer;
			},
			prepareBinaryData: async (data, name, mime) => ({ data, name, mime }),
		},
	};
	return new SharkPos().execute.call(context).then((output) => ({ output: output[0], calls }));
}

test("emits with a key that a retry of the same execution repeats", async () => {
	const params = { operation: "emit", documentKind: "boleta", body: '{"amount_total": 1}', idempotencyKey: "", dryRun: false };
	const first = await run(params, [{ folio: 1 }], { items: 2 });
	const second = await run(params, [{ folio: 1 }], { items: 2 });
	const keys = (found) => found.calls.map((call) => call.headers["Idempotency-Key"]);
	assert.deepEqual(keys(first), keys(second));
	assert.equal(new Set(keys(first)).size, 2);
	// The next round of a loop is another sale.
	const next = await run(params, [{ folio: 1 }], { items: 2, round: 1 });
	assert.equal(new Set([...keys(first), ...keys(next)]).size, 4);
	assert.equal(first.calls[0].url, "https://sandbox.sharkpos.cl/api/v1/dte/boleta/emit/");
	assert.deepEqual(first.calls[0].body, { amount_total: 1 });
	assert.equal(first.output[1].pairedItem.item, 1);
});

test("your own key and dry run", async () => {
	const { calls } = await run({ operation: "emit", documentKind: "factura", body: {}, idempotencyKey: "order-1001", dryRun: true }, [{}]);
	assert.equal(calls[0].headers["Idempotency-Key"], "order-1001");
	assert.deepEqual(calls[0].qs, { dry_run: "true" });
});

test("lists every page and respects the limit", async () => {
	const page = (ids, next) => ({ documents: ids.map((id) => ({ id })), has_more: Boolean(next), next_cursor: next });
	const all = await run({ operation: "list", returnAll: true, filters: { period: "2026-12" } }, [page([1, 2], "c"), page([3])]);
	assert.deepEqual(all.output.map((item) => item.json.id), [1, 2, 3]);
	assert.equal(all.calls[1].qs.cursor, "c");
	const some = await run({ operation: "list", returnAll: false, limit: 2, filters: {} }, [page([1, 2], "c")]);
	assert.equal(some.calls.length, 1);
});

test("pdf, errors and continue on fail", async () => {
	const { output } = await run({ operation: "pdf", pdfKind: "b2b", dteId: "abc" }, [Buffer.from("%PDF")]);
	assert.equal(output[0].binary.data.name, "abc.pdf");
	const params = { operation: "emit", documentKind: "boleta", body: "{", idempotencyKey: "", dryRun: false };
	await assert.rejects(run(params, [{}]), /not valid JSON/);
	assert.match((await run(params, [{}], { soft: true })).output[0].json.error, /not valid JSON/);
	await assert.rejects(run({ operation: "get", dteId: "x" }, [new Error("boom")]));
});

test("the credential defaults to the sandbox and the package lists its files", () => {
	assert.equal(new SharkPosApi().properties[1].default, "https://sandbox.sharkpos.cl");
	const pkg = require("../package.json");
	for (const file of [...pkg.n8n.nodes, ...pkg.n8n.credentials]) require("../" + file);
});
