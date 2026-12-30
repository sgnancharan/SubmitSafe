# Health Endpoint Contract

- **Function name**: `health`
- **Route**: `GET /functions/v1/health`
- **Auth**: Public (`verify_jwt: false` in `supabase/config.jsonc`)
- **CORS**: Supports `OPTIONS` preflight (`204 No Content`)

## Purpose

Provides a lightweight liveness check for the SUBMITSAFE Supabase Edge Runtime without contacting external APIs or disclosing internal configuration or credentials.

## Request

- **Method**: `GET`
- **Headers**:
  - `apikey` (optional locally when `verify_jwt: false`; recommended when calling hosted Supabase Edge Functions)
- **Body**: None

## Responses

### `200 OK`

```json
{
  "status": "ok",
  "service": "submitsafe-edge",
  "function": "health",
  "version": "0.1.0",
  "timestamp": "2026-12-29T15:20:00.000Z"
}
```

Headers include:
- `Content-Type: application/json; charset=utf-8`
- `Cache-Control: no-store`

### `405 Method Not Allowed`

Returned when called with any method other than `GET` or `OPTIONS`.

```json
{
  "error": {
    "code": "METHOD_NOT_ALLOWED",
    "message": "Method POST is not allowed. Use GET."
  },
  "timestamp": "2026-12-29T15:20:00.000Z"
}
```
