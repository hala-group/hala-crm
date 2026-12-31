# Security & Sensitive Data

## Sensitive Fields
The following fields are classified as SENSITIVE and require 
special handling throughout the system:

| Entity | Sensitive Fields |
|--------|-----------------|
| Device | `mac_address`, `device_key`, `username` |
| User | `password_hash`, `refresh_token` |
| Customer | `phone`, `address` |

## Rules

### Never Log Sensitive Data
- **NEVER** log MAC addresses, device keys, or usernames to stdout, 
  files, or external services.
- **NEVER** include sensitive fields in error responses or stack traces.
- Use `@Exclude()` from `class-transformer` on sensitive entity 
  properties to prevent accidental serialization.

### Password Security
- Hash passwords with **bcryptjs** using **12 salt rounds**.
- Never store plaintext passwords anywhere.
- Never return `password_hash` in any API response.
- Refresh tokens are stored hashed (bcrypt) in the database.

### API Response Serialization
- Use `ClassSerializerInterceptor` globally to auto-apply `@Exclude()`.
- Create explicit Response DTOs for every endpoint that returns data.
- Keep secrets out of `toJSON()` of an entity that a controller returns.

### URL Security
- Customer phone numbers and addresses MUST NOT appear in URL 
  query parameters — use POST body or route params.
- Device MAC addresses MUST NOT appear in URLs — use POST body.
- Search endpoints that accept MAC/phone use POST body, not GET params.

### Authentication Security
- JWT access tokens expire in **15 minutes**.
- JWT refresh tokens expire in **7 days** and are single-use 
  (rotation on every refresh).
- Failed login attempts should NOT reveal whether the email or 
  password was wrong — use generic "Invalid credentials" message.
- Rate limit the login endpoint: **5 attempts per minute per IP**.

### HTTP Security Headers
- Apply `helmet()` middleware globally.
- Enable CORS only for known origins (`http://localhost:4200` in dev).
- Set `X-Content-Type-Options: nosniff`.
- Set `X-Frame-Options: DENY`.

### Database Security
- Never pass request objects as a filter; use validated DTO values.
- Escape user input used in a regular expression.
- Database credentials in `.env` only — never committed to git.
