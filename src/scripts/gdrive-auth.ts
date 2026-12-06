import 'dotenv/config';
import http from 'node:http';
import { URL } from 'node:url';

/**
 * One-time interactive OAuth2 helper to obtain `GOOGLE_DRIVE_REFRESH_TOKEN`
 * for a personal Gmail Google Drive account.
 *
 * Usage:
 *   1. Fill GOOGLE_DRIVE_CLIENT_ID and GOOGLE_DRIVE_CLIENT_SECRET in .env
 *   2. Add http://127.0.0.1:48921/oauth2callback as Authorized Redirect URI in Google Cloud Console
 *   3. Run: npm run gdrive:auth
 */
const CLIENT_ID = process.env.GOOGLE_DRIVE_CLIENT_ID?.trim();
const CLIENT_SECRET = process.env.GOOGLE_DRIVE_CLIENT_SECRET?.trim();
const PORT = 48921;
const REDIRECT_URI = `http://127.0.0.1:${PORT}/oauth2callback`;
const SCOPE = 'https://www.googleapis.com/auth/drive.file';

if (!CLIENT_ID || !CLIENT_SECRET) {
  console.error(
    'Thiếu GOOGLE_DRIVE_CLIENT_ID hoặc GOOGLE_DRIVE_CLIENT_SECRET trong .env. Hãy cấu hình trước rồi chạy lại.',
  );
  process.exit(1);
}

const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
authUrl.searchParams.set('client_id', CLIENT_ID);
authUrl.searchParams.set('redirect_uri', REDIRECT_URI);
authUrl.searchParams.set('response_type', 'code');
authUrl.searchParams.set('scope', SCOPE);
authUrl.searchParams.set('access_type', 'offline');
authUrl.searchParams.set('prompt', 'consent');

const server = http.createServer(async (req, res) => {
  try {
    const reqUrl = new URL(req.url ?? '/', `http://127.0.0.1:${PORT}`);
    if (reqUrl.pathname !== '/oauth2callback') {
      res.writeHead(404);
      res.end('Not Found');
      return;
    }
    const code = reqUrl.searchParams.get('code');
    if (!code) {
      res.writeHead(400);
      res.end('Missing authorization code');
      return;
    }

    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: CLIENT_ID,
        client_secret: CLIENT_SECRET,
        redirect_uri: REDIRECT_URI,
        grant_type: 'authorization_code',
      }).toString(),
    });
    const payload = (await tokenRes.json()) as { refresh_token?: string; error?: string };
    if (!tokenRes.ok || !payload.refresh_token) {
      res.writeHead(500);
      res.end(`OAuth failed: ${payload.error ?? 'missing refresh_token'}`);
      console.error('OAuth failed:', payload);
      server.close();
      process.exit(1);
    }

    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<h2>Đã ủy quyền Google Drive thành công! Bạn có thể đóng tab này và quay lại terminal.</h2>');
    console.log('\n=== THÀNH CÔNG! Dán dòng sau vào file .env ===');
    console.log(`GOOGLE_DRIVE_API_ENABLED=true`);
    console.log(`GOOGLE_DRIVE_REFRESH_TOKEN=${payload.refresh_token}`);
    server.close();
  } catch (err) {
    console.error(err);
    res.writeHead(500);
    res.end('Internal Error');
    server.close();
    process.exit(1);
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log('\nMở đường dẫn sau trên trình duyệt và đăng nhập tài khoản Google Drive nhận sao lưu:\n');
  console.log(authUrl.toString());
  console.log(`\nĐang chờ callback tại ${REDIRECT_URI} ...`);
});
