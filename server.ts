import "dotenv/config";
import express, { Request, Response, NextFunction } from "express";
import axios from "axios";
import ngrok from "@ngrok/ngrok";
import { createHash } from "crypto";

// ─────────────────────────────────────────────
// CONFIG — loaded from .env
// ─────────────────────────────────────────────
const PORT = Number(process.env.PORT ?? 3000);
const CALLBACK_PATH = "/callback";

const FASPAY_URL =
  process.env.FASPAY_URL ?? "https://xpress-sandbox.faspay.co.id/v4/post";
const FASPAY_MERCHANT_USER_ID = process.env.FASPAY_MERCHANT_USER_ID ?? "";
const FASPAY_MERCHANT_PASSWORD = process.env.FASPAY_MERCHANT_PASSWORD ?? "";
const NGROK_AUTHTOKEN = process.env.NGROK_AUTHTOKEN ?? "";

// ── Signature helpers ─────────────────────────────────────
// Trigger signature: SHA1( MD5(userId + password + billNo + billTotal) )
function generateSignature(billNo: string, billTotal: string): string {
  const raw =
    FASPAY_MERCHANT_USER_ID + FASPAY_MERCHANT_PASSWORD + billNo + billTotal;
  const md5 = createHash("md5").update(raw).digest("hex").toLowerCase();
  const signature = createHash("sha1").update(md5).digest("hex").toLowerCase();

  console.log("\n─── Signature Debug ─────────────────────────");
  console.log("user_id   :", FASPAY_MERCHANT_USER_ID);
  console.log("raw string:", raw);
  console.log("MD5       :", md5);
  console.log("Signature :", signature);

  return signature;
}

// Callback signature: SHA1( MD5(userId + password + billNo + paymentStatusCode) )
function validateCallbackSignature(
  billNo: string,
  paymentStatusCode: string,
  receivedSignature: string,
): boolean {
  const raw =
    FASPAY_MERCHANT_USER_ID +
    FASPAY_MERCHANT_PASSWORD +
    billNo +
    paymentStatusCode;
  const md5 = createHash("md5").update(raw).digest("hex").toLowerCase();
  const expected = createHash("sha1").update(md5).digest("hex").toLowerCase();

  console.log("\n─── Callback Signature Debug ────────────────");
  console.log("user_id           :", FASPAY_MERCHANT_USER_ID);
  console.log("raw string        :", raw);
  console.log("MD5               :", md5);
  console.log("Expected signature:", expected);
  console.log("Received signature:", receivedSignature?.toLowerCase());

  return expected === receivedSignature?.toLowerCase();
}

function toDateString(date: Date): string {
  return date.toISOString().replace("T", " ").split(".")[0];
}

// Default Faspay payload — return_url will be injected automatically from ngrok
const DEFAULT_PAYLOAD = {
  merchant_id: process.env.FASPAY_MERCHANT_ID,
  bill_no: Math.random().toString(36).substring(2, 15),
  bill_date: toDateString(new Date()),
  bill_expired: toDateString(new Date(Date.now() + 24 * 60 * 60 * 1000)),
  bill_gross: "0",
  bill_miscfee: "0",
  bill_total: "1000000",
  bill_desc: "Pembayaran #12345678",
  cust_no: "12",
  payment_channel: ["500", "800", "801", "802", "402"],
  cust_name: "Nur Auliya",
  msisdn: "628122131187",
  email: "ngetest@gmail.com",
  billing_address: "jalan pintu air raya",
  billing_address_city: "Jakarta Pusat",
  billing_address_region: "DKI Jakarta",
  billing_address_state: "Indonesia",
  billing_address_poscode: "10710",
  billing_address_country_code: "ID",
  receiver_name_for_shipping: "Nur Auliya",
  shipping_address: "jalan pintu air raya",
  shipping_address_city: "Jakarta Pusat",
  shipping_address_region: "DKI Jakarta",
  shipping_address_state: "Indonesia",
  shipping_address_poscode: "10710",
  shipping_address_country_code: "ID",
  item: [
    {
      product: "Invoice No. inv-985/2017-03/1234567891",
      qty: "1",
      amount: "1000000",
    },
  ],
  button_color: "333333",
  background_color: "333333",
  // signature is computed dynamically — see generateSignature()
};
// ─────────────────────────────────────────────

let ngrokPublicUrl = "";

const app = express();
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// ── Request logger middleware ─────────────────
app.use((req: Request, _res: Response, next: NextFunction) => {
  const ts = new Date().toISOString();
  console.log(`\n[${ts}] ${req.method} ${req.path}`);
  next();
});

// ── POST /trigger — send request to Faspay ────
app.post("/trigger", async (req: Request, res: Response) => {
  if (!ngrokPublicUrl) {
    res.status(503).json({ error: "ngrok tunnel is not ready yet" });
    return;
  }

  const returnUrl = `${ngrokPublicUrl}${CALLBACK_PATH}`;
  const merged = {
    ...DEFAULT_PAYLOAD,
    ...req.body, // allow caller to override any field
    return_url: returnUrl, // always use the live ngrok URL
  };

  // Calculate and inject signature using the final bill_no + bill_total
  const payload = {
    ...merged,
    signature: generateSignature(
      String(merged.bill_no),
      String(merged.bill_total),
    ),
  };

  console.log("\n─── Sending to Faspay ───────────────────────");
  console.log("URL      :", FASPAY_URL);
  console.log("return_url:", returnUrl);
  console.log("payload  :", JSON.stringify(payload, null, 2));

  try {
    const response = await axios.post(FASPAY_URL, payload, {
      headers: {
        "content-type": "application/json",
      },
    });

    console.log("\n─── Faspay Response ─────────────────────────");
    console.log(JSON.stringify(response.data, null, 2));

    res.json({
      ok: true,
      faspay: response.data,
      return_url: returnUrl,
    });
  } catch (err: unknown) {
    const error = err as {
      response?: { data: unknown; status: number };
      message: string;
    };
    console.error("\n─── Faspay Error ────────────────────────────");
    console.error(error.response?.data ?? error.message);

    res.status(error.response?.status ?? 500).json({
      ok: false,
      error: error.response?.data ?? error.message,
    });
  }
});

// ── GET + POST /callback — receive Faspay callback ──
const handleCallback = (req: Request, res: Response) => {
  const ts = new Date().toISOString();
  const body = req.body ?? {};

  const billNo = String(body.MERCHANT_TRANID.split("_")[0] ?? "");
  const paymentStatusCode = String(body.TXN_STATUS ?? "");
  const receivedSignature = String(body.SIGNATURE ?? "");

  // ── Signature validation ───────────────────────
  const isValid = validateCallbackSignature(
    billNo,
    paymentStatusCode,
    receivedSignature,
  );

  console.log("\n╔══════════════════════════════════════════════╗");
  console.log(`║  CALLBACK RECEIVED  [${ts}]`);
  console.log("╠══════════════════════════════════════════════╣");
  console.log("║  METHOD    :", req.method);
  console.log(`║  SIGNATURE : ${isValid ? "✅ VALID" : "❌ INVALID"}`);
  console.log("╠══════════════════════════════════════════════╣");
  console.log("║  HEADERS   :", JSON.stringify(req.headers, null, 2));
  console.log("║  BODY      :", JSON.stringify(body, null, 2));
  console.log("╚══════════════════════════════════════════════╝\n");

  // Always return 200 so Faspay doesn't retry
  res
    .status(200)
    .json({ status: "received", timestamp: ts, signature_valid: isValid });
};

app.get(CALLBACK_PATH, handleCallback);
app.post(CALLBACK_PATH, handleCallback);

// ── Startup ───────────────────────────────────
app.listen(PORT, async () => {
  console.log("╔═══════════════════════════════════════════╗");
  console.log("║     Faspay Express v4 Callback Tester     ║");
  console.log("╠═══════════════════════════════════════════╣");
  console.log(`║  Local: http://localhost:${PORT}             ║`);
  console.log("╠═══════════════════════════════════════════╣");

  if (!NGROK_AUTHTOKEN) {
    console.log("║  ⚠️  NGROK_AUTHTOKEN not set!             ║");
    console.log("║  Set it in env or in the CONFIG section.  ║");
    console.log("║  Get free token: https://ngrok.com        ║");
    console.log(`║  Callback URL will use localhost only.    ║`);
    console.log("╚═══════════════════════════════════════════╝\n");
    ngrokPublicUrl = `http://localhost:${PORT}`;
    return;
  }

  try {
    console.log("║  Starting ngrok tunnel...                 ║");
    const listener = await ngrok.connect({
      addr: PORT,
      authtoken: NGROK_AUTHTOKEN,
    });
    ngrokPublicUrl = listener.url() ?? "";

    console.log("║                                           ║");
    console.log(`║  🌍 Public: ${ngrokPublicUrl}`);
    console.log("║                                           ║");
    console.log(`║  🪃  Callback: ${ngrokPublicUrl}${CALLBACK_PATH}`);
    console.log("║                                           ║");
    console.log("╠═══════════════════════════════════════════╣");
    console.log("║  POST /trigger  → send request to Faspay  ║");
    console.log("║  GET  /callback → receive Faspay callback ║");
    console.log("║  POST /callback → receive Faspay callback ║");
    console.log("╚═══════════════════════════════════════════╝\n");
  } catch (err) {
    console.error("║  ❌ ngrok failed to start:", err);
    console.log("╚═══════════════════════════════════════════╝\n");
    ngrokPublicUrl = `http://localhost:${PORT}`;
  }
});
