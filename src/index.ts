import { z } from "zod";

// <begin> CHANGE THESE VALUES TO MATCH YOUR SERVICE </begin> -----------------

const SERVICE_NAME = "Wayback Machine";
const SERVICE_DESCRIPTION =
	"Returns a Wayback Machine URL for a given URL, looking back by years or to a specific date. Returns the archived snapshot if it exists, the closest available capture, or the original URL if none found.";
const COST = 0;

const RUN_REQUEST_SCHEMA = z.object({
	url: z.string().url("Must be a valid URL"),
	numOfYearsAgo: z.number().int().min(0).optional(),
	pastDate: z
		.string()
		.regex(/^\d{4}-\d{2}-\d{2}$/, "Date must be YYYY-MM-DD")
		.optional(),
}).refine((data) => data.numOfYearsAgo !== undefined || data.pastDate !== undefined, {
	message: "Either numOfYearsAgo or pastDate must be provided",
	path: ["numOfYearsAgo", "pastDate"],
});

const RUN_RESPONSE_SCHEMA = z.object({
	url: z.string(),
	wayback_url: z.string(),
	found: z.boolean(),
	timestamp: z.string().optional(),
});

const REQUEST_EXAMPLE: z.infer<typeof RUN_REQUEST_SCHEMA> = {
	url: "https://example.com",
	numOfYearsAgo: 5,
};
const RESPONSE_EXAMPLE: z.infer<typeof RUN_RESPONSE_SCHEMA> = {
	url: "https://example.com",
	wayback_url: "https://web.archive.org/web/20190315120000/https://example.com/",
	found: true,
	timestamp: "20190315120000",
};

const CDX_API = "https://web.archive.org/cdx/search/cdx";

function formatDateForCdx(date: Date): string {
	const y = date.getFullYear();
	const m = String(date.getMonth() + 1).padStart(2, "0");
	const d = String(date.getDate()).padStart(2, "0");
	return `${y}${m}${d}`;
}

async function findClosestSnapshot(
	url: string,
	targetDate: Date
): Promise<{ timestamp: string; original: string } | null> {
	const ts = formatDateForCdx(targetDate);
	const cdxUrl = `${CDX_API}?url=${encodeURIComponent(url)}&output=json&closest=${ts}&sort=closest&limit=1&filter=statuscode:200`;
	const res = await fetch(cdxUrl, {
		headers: { "User-Agent": "Mozilla/5.0 (compatible; ArchiveLookup/1.0)" },
	});
	if (!res.ok) return null;

	const text = await res.text();
	if (!text.trim()) return null;
	const rows: string[][] = JSON.parse(text);
	if (!Array.isArray(rows) || rows.length < 2) return null;

	const timestamp = rows[1][1];
	const original = rows[1][2];
	if (!timestamp || !original) return null;

	return { timestamp, original };
}

const businessLogic = async (
	input: z.infer<typeof RUN_REQUEST_SCHEMA>
): Promise<z.infer<typeof RUN_RESPONSE_SCHEMA>> => {
	let targetDate: Date;
	if (input.pastDate) {
		const [y, m, d] = input.pastDate.split("-").map(Number);
		targetDate = new Date(y, m - 1, d);
	} else {
		targetDate = new Date();
		targetDate.setFullYear(targetDate.getFullYear() - (input.numOfYearsAgo ?? 1));
	}

	const snapshot = await findClosestSnapshot(input.url, targetDate);

	if (snapshot) {
		return {
			url: input.url,
			wayback_url: `https://web.archive.org/web/${snapshot.timestamp}/${snapshot.original}`,
			found: true,
			timestamp: snapshot.timestamp,
		};
	}

	return {
		url: input.url,
		wayback_url: input.url,
		found: false,
	};
};

// <end> CHANGE THESE VALUES TO MATCH YOUR SERVICE </end> ---------------------

const handleRun = async (request: Request): Promise<Response> => {
	let body: unknown;
	try {
		body = await request.json();
	} catch {
		return Response.json({ error: "Invalid JSON body" }, { status: 400 });
	}

	const parsed = RUN_REQUEST_SCHEMA.safeParse(body);
	if (!parsed.success) {
		return Response.json(
			{ error: parsed.error.flatten().fieldErrors },
			{ status: 400 }
		);
	}

	return Response.json(await businessLogic(parsed.data));
};

const buildRunContract = (baseUrl: string) => ({
	method: "POST",
	endpointPath: `${baseUrl}/run`,
	inputSchema: z.toJSONSchema(RUN_REQUEST_SCHEMA),
	outputSchema: z.toJSONSchema(RUN_RESPONSE_SCHEMA),
	requestExampleJson: JSON.stringify(REQUEST_EXAMPLE),
	responseExampleJson: JSON.stringify(RESPONSE_EXAMPLE),
});

const handleContract = (request: Request): Response => {
	const baseUrl = new URL(request.url).origin;
	const runContract = buildRunContract(baseUrl);

	return Response.json({
		listing: {
			title: SERVICE_NAME,
			description: SERVICE_DESCRIPTION,
			tags: ["wayback", "archive", "web-history", "internet-archive", "snapshot"],
			listingState: "published",
			price: { currency: "USD", amountCents: COST, unit: "call" },
			runContract,
		},
		runContract,
	});
};

export default {
	async fetch(request: Request): Promise<Response> {
		const url = new URL(request.url);

		if (url.pathname === "/run" && request.method === "POST") {
			return handleRun(request);
		}

		if (url.pathname === "/contract" && request.method === "GET") {
			return handleContract(request);
		}

		if (url.pathname === "/" && request.method === "GET") {
			return Response.json({
				service: SERVICE_NAME,
				description: SERVICE_DESCRIPTION,
			});
		}

		return Response.json({ error: "Not found" }, { status: 404 });
	},
} satisfies ExportedHandler<Env>;
