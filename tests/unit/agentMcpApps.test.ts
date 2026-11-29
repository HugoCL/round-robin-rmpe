import assert from "node:assert/strict";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createLaListaMcpServer } from "../../lib/agent-mcp";

const ASSIGNMENT_VIEW_URI = "ui://la-lista/assignment.html";

async function connectedClient() {
	const server = createLaListaMcpServer({
		tokenId: "token",
		tokenHash: "hash",
		teams: [],
	} as never);
	const [clientTransport, serverTransport] =
		InMemoryTransport.createLinkedPair();
	const client = new Client({ name: "test-client", version: "1.0.0" });
	await Promise.all([
		server.connect(serverTransport),
		client.connect(clientTransport),
	]);
	return { client, server };
}

function resourceUriOf(tool: { _meta?: Record<string, unknown> }) {
	const ui = tool._meta?.ui as { resourceUri?: string } | undefined;
	return ui?.resourceUri;
}

test("the assignment tools point at the La Lista card and the context tool does not", async () => {
	const { client, server } = await connectedClient();
	try {
		const { tools } = await client.listTools();
		const byName = new Map(tools.map((tool) => [tool.name, tool]));

		for (const name of ["la_lista_preview_assignment", "la_lista_assign_pr"]) {
			const tool = byName.get(name);
			assert.ok(tool, `${name} is listed`);
			assert.equal(resourceUriOf(tool), ASSIGNMENT_VIEW_URI);
		}
		const context = byName.get("la_lista_get_context");
		assert.ok(context);
		assert.equal(resourceUriOf(context), undefined);
	} finally {
		await client.close();
		await server.close();
	}
});

test("the card resource is an inlined HTML document", async () => {
	const { client, server } = await connectedClient();
	try {
		const { resources } = await client.listResources();
		assert.ok(
			resources.some((resource) => resource.uri === ASSIGNMENT_VIEW_URI),
		);

		const { contents } = await client.readResource({
			uri: ASSIGNMENT_VIEW_URI,
		});
		assert.equal(contents.length, 1);
		const [content] = contents;
		assert.equal(content?.mimeType, "text/html;profile=mcp-app");
		const html = (content as { text: string }).text;
		assert.match(html, /^<!doctype html>/i);
		assert.match(html, /<script>[\s\S]+<\/script>/);
		assert.doesNotMatch(html, /<script[^>]+src=/);
	} finally {
		await client.close();
		await server.close();
	}
});
