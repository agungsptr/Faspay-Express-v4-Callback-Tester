# Faspay Express v4 Callback Tester

A single-file TypeScript tool to:
1. Send a payment request to Faspay Express v4 (`POST /trigger`)
2. Receive the callback Faspay sends back (`GET/POST /callback`)
3. Expose your localhost publicly via ngrok so Faspay can reach you

## Prerequisites

- [Bun](https://bun.sh) installed
- A free ngrok authtoken from https://dashboard.ngrok.com/get-started/your-authtoken
- Faspay merchant credentials (Merchant ID, User ID, and Password)

## Setup

```bash
bun install
```

## Configuration

Copy `.env.example` to `.env` and fill in your values:

```bash
cp .env.example .env
```

| Variable | Description |
|---|---|
| `PORT` | Local port (default: `3000`) |
| `FASPAY_URL` | Faspay endpoint (sandbox or production). Defaults to `https://xpress-sandbox.faspay.co.id/v4/post` |
| `FASPAY_MERCHANT_ID` | Your Faspay merchant ID |
| `FASPAY_MERCHANT_USER_ID` | Your Faspay merchant user ID (used for signature) |
| `FASPAY_MERCHANT_PASSWORD` | Your Faspay merchant password (used for signature) |
| `NGROK_AUTHTOKEN` | Your ngrok authtoken |

> **Note:** The request signature is computed automatically on every `/trigger` call using the algorithm:
> `SHA1( MD5(userId + password + billNo + billTotal) )`

## Run

```bash
bun run server.ts
# or with env vars inline:
NGROK_AUTHTOKEN=your_token bun run server.ts
```

On startup you'll see your public ngrok URL printed to the console.

## Endpoints

### `POST /trigger`
Sends a payment request to Faspay. The `return_url` is automatically set to your live ngrok callback URL and the `signature` is computed from your merchant credentials.

You can override any default payload field:
```bash
curl -X POST http://localhost:3000/trigger \
  -H 'Content-Type: application/json' \
  -d '{"bill_no": "999446", "bill_total": "50000"}'
```

Response:
```json
{
  "ok": true,
  "faspay": {
    "bill_no": "999446",
    "merchant_id": "36808",
    "response_code": "00",
    "response_desc": "Sukses",
    "redirect_url": "https://shorturl-sandbox.faspay.co.id/XDx6l4"
  },
  "return_url": "https://xxxx.ngrok-free.app/callback"
}
```

### `GET /callback` and `POST /callback`
The endpoint Faspay calls after payment. All request details (headers + body) are logged to the terminal.

## Signature Algorithm

For every `/trigger` request, the signature is automatically generated as follows:

```
raw   = FASPAY_MERCHANT_USER_ID + FASPAY_MERCHANT_PASSWORD + bill_no + bill_total
md5   = MD5(raw)
sig   = SHA1(md5)
```

The debug output is printed to the console so you can verify it against the Faspay documentation.

## Flow

```
[you] POST /trigger
       → computes signature from merchant credentials
       → sends request to Faspay API
       ← gets redirect_url

[user] opens redirect_url in browser, completes payment

[faspay] POST https://xxxx.ngrok-free.app/callback
              → ngrok proxies to localhost:3000/callback
              ← 200 OK, payload logged to terminal
```
