// EDK2 Webflash's USB helper for Windows: lets https://flash.gahingwoo.com
// reach a Rockchip board through Rockchip's Rockusb driver.
// SPDX-License-Identifier: GPL-2.0
//
// Started by double click. It listens on 127.0.0.1 only, on a port Windows
// picks, makes a random token and opens the page with both in the address
// (after "#", so they are not sent to the web server). The page connects by
// WebSocket. One message is one request or one answer, as in
// src/rockusb/frames.ts of Maskrom Studio; rockusb-core.h carries it out and
// decides what is allowed: a fixed list of operations, only USB vendor ID
// 2207, only devices on the Rockusb driver.
//
// A connection is accepted only with the page's exact Origin, this exact
// Host (a name that resolves to 127.0.0.1 has another one) and the token.
// There is one connection in the life of the process: a second one is
// refused, and the process ends when the first closes, or when none came
// for ten minutes. With --no-browser it only prints the address.
//
// TEST_ORIGIN (helper/build.sh) makes a test build, for a page on localhost.

#include <winsock2.h>
#include <ws2tcpip.h>
#include "rockusb-core.h"
#include <shellapi.h>
#include <bcrypt.h>
#include <io.h>
#include <map>

#ifdef TEST_ORIGIN
static const char kOrigin[] = TEST_ORIGIN;
#else
static const char kOrigin[] = "https://flash.gahingwoo.com";
#endif
// While the feature is behind a flag in the page's address, the helper sets it.
static const char kPage[] = "/?rockusb=1#helper=";
static const char kProtocol[] = "flash-helper.1";
static const DWORD kIdleMs = 10 * 60 * 1000;
static const DWORD kHandshakeMs = 5000;
static const size_t kMaxHead = 8192;
static const LONG kMaxHandshakes = 8;

static std::string g_host, g_token;
static volatile LONG g_connected, g_handshakes, g_busy;
static SOCKET g_socket = INVALID_SOCKET;
static CRITICAL_SECTION g_sending;
static HANDLE g_request;
static Bytes g_frame;

// --- WebSocket -----------------------------------------------------------------

static std::string Base64(const BYTE *p, size_t n)
{
	static const char abc[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
	std::string s;
	for (size_t i = 0; i < n; i += 3) {
		DWORD v = (DWORD)p[i] << 16 | (i + 1 < n ? p[i + 1] << 8 : 0) | (i + 2 < n ? p[i + 2] : 0);
		s += abc[v >> 18]; s += abc[(v >> 12) & 63];
		s += i + 1 < n ? abc[(v >> 6) & 63] : '=';
		s += i + 2 < n ? abc[v & 63] : '=';
	}
	return s;
}

/** SHA-1, which the WebSocket handshake asks for (RFC 6455, 4.2.2). It protects nothing here. */
static void Sha1(const std::string &text, BYTE out[20])
{
	DWORD h[5] = { 0x67452301, 0xEFCDAB89, 0x98BADCFE, 0x10325476, 0xC3D2E1F0 };
	std::string m = text + (char)0x80;
	while (m.size() % 64 != 56) m += (char)0;
	unsigned long long bits = (unsigned long long)text.size() * 8;
	for (int i = 7; i >= 0; i--) m += (char)(bits >> (8 * i));
	for (size_t at = 0; at < m.size(); at += 64) {
		DWORD w[80];
		for (int i = 0; i < 16; i++) {
			const BYTE *p = (const BYTE *)m.data() + at + i * 4;
			w[i] = (DWORD)p[0] << 24 | p[1] << 16 | p[2] << 8 | p[3];
		}
		for (int i = 16; i < 80; i++) { DWORD x = w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16]; w[i] = x << 1 | x >> 31; }
		DWORD a = h[0], b = h[1], c = h[2], d = h[3], e = h[4];
		for (int i = 0; i < 80; i++) {
			DWORD f = i < 20 ? ((b & c) | (~b & d)) + 0x5A827999 : i < 40 ? (b ^ c ^ d) + 0x6ED9EBA1
				: i < 60 ? ((b & c) | (b & d) | (c & d)) + 0x8F1BBCDC : (b ^ c ^ d) + 0xCA62C1D6;
			DWORD t = (a << 5 | a >> 27) + f + e + w[i];
			e = d; d = c; c = b << 30 | b >> 2; b = a; a = t;
		}
		h[0] += a; h[1] += b; h[2] += c; h[3] += d; h[4] += e;
	}
	for (int i = 0; i < 20; i++) out[i] = (BYTE)(h[i / 4] >> (24 - 8 * (i % 4)));
}

static bool SendAll(SOCKET s, const BYTE *p, size_t n)
{
	while (n > 0) {
		int k = send(s, (const char *)p, (int)n, 0);
		if (k <= 0) return false;
		p += k; n -= (size_t)k;
	}
	return true;
}

static bool RecvAll(SOCKET s, BYTE *p, size_t n)
{
	while (n > 0) {
		int k = recv(s, (char *)p, (int)n, 0);
		if (k <= 0) return false;
		p += k; n -= (size_t)k;
	}
	return true;
}

/** One frame from this side: never in pieces, never masked. */
static bool SendFrame(BYTE opcode, const BYTE *p, size_t n)
{
	Bytes f;
	f.reserve(n + 10);
	f.push_back((BYTE)(0x80 | opcode));
	if (n < 126) f.push_back((BYTE)n);
	else if (n < 65536) { f.push_back(126); f.push_back((BYTE)(n >> 8)); f.push_back((BYTE)n); }
	else { f.push_back(127); for (int i = 7; i >= 0; i--) f.push_back((BYTE)((unsigned long long)n >> (8 * i))); }
	f.insert(f.end(), p, p + n);
	EnterCriticalSection(&g_sending);
	bool ok = SendAll(g_socket, &f[0], f.size());
	LeaveCriticalSection(&g_sending);
	return ok;
}

/** The page is gone, or broke the rules (then `code` tells it): stop what runs, give the driver a moment, end. */
static void Finish(WORD code, UINT exitCode)
{
	CancelAll();
	if (code) {
		BYTE b[2] = { (BYTE)(code >> 8), (BYTE)code };
		SendFrame(8, b, 2);
		shutdown(g_socket, SD_SEND);
	}
	Sleep(200);
	End(exitCode);
}

static void Answer(const Bytes &payload)
{
	// Before sending: the page may ask the next thing as soon as it has this.
	InterlockedExchange(&g_busy, 0);
	if (!SendFrame(2, &payload[0], payload.size())) Finish(0, EXIT_FRONT_CLOSED);
}

static DWORD WINAPI WorkThread(void *)
{
	for (;;) {
		WaitForSingleObject(g_request, INFINITE);
		Bytes f;
		f.swap(g_frame);
		// While the page is connected: a PC that goes to sleep in the middle of a write leaves a board that does not start. Ends with this thread.
		SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED);
		Handle(f);
	}
}

/** Reads until the connection closes, so a page that goes away is seen during a transfer too. */
static void ReadMessages()
{
	Bytes message;
	bool started = false;
	for (;;) {
		BYTE h[14];
		if (!RecvAll(g_socket, h, 2)) Finish(0, EXIT_FRONT_CLOSED);
		bool fin = (h[0] & 0x80) != 0;
		BYTE op = h[0] & 0x0F;
		unsigned long long n = h[1] & 0x7F;
		if ((h[0] & 0x70) || !(h[1] & 0x80)) Finish(1002, EXIT_PROTOCOL);
		if (n >= 126) {
			int k = n == 126 ? 2 : 8;
			if (!RecvAll(g_socket, h + 2, k)) Finish(0, EXIT_FRONT_CLOSED);
			n = 0;
			for (int i = 0; i < k; i++) n = n << 8 | h[2 + i];
		}
		if (op >= 8 ? (n > 125 || !fin) : n > kMaxFrame - message.size()) Finish(op >= 8 ? 1002 : 1009, EXIT_PROTOCOL);
		BYTE mask[4];
		if (!RecvAll(g_socket, mask, 4)) Finish(0, EXIT_FRONT_CLOSED);
		Bytes p((size_t)n);
		if (n && !RecvAll(g_socket, &p[0], p.size())) Finish(0, EXIT_FRONT_CLOSED);
		for (size_t i = 0; i < p.size(); i++) p[i] ^= mask[i & 3];
		if (op == 8) Finish(1000, EXIT_FRONT_CLOSED);
		if (op == 9) { SendFrame(10, p.data(), p.size()); continue; }
		if (op == 10) continue;
		if (op == 1) Finish(1003, EXIT_PROTOCOL);
		if (op != (started ? 0 : 2)) Finish(1002, EXIT_PROTOCOL);
		message.insert(message.end(), p.begin(), p.end());
		started = !fin;
		if (started) continue;
		// One request at a time, and never an empty one.
		if (message.empty() || InterlockedExchange(&g_busy, 1)) Finish(1008, EXIT_PROTOCOL);
		g_frame.swap(message);
		message.clear();
		SetEvent(g_request);
	}
}

// --- the handshake -------------------------------------------------------------

/** The same time for every token of the right length. */
static bool SameToken(const std::string &a)
{
	if (a.size() != g_token.size()) return false;
	volatile BYTE d = 0;
	for (size_t i = 0; i < a.size(); i++) d = (BYTE)(d | (a[i] ^ g_token[i]));
	return d == 0;
}

static std::string Trim(const std::string &s)
{
	size_t a = s.find_first_not_of(" \t"), b = s.find_last_not_of(" \t");
	return a == std::string::npos ? "" : s.substr(a, b - a + 1);
}

static std::vector<std::string> Split(const std::string &s)
{
	std::vector<std::string> out;
	for (size_t at = 0; at <= s.size(); ) {
		size_t c = s.find(',', at);
		if (c == std::string::npos) c = s.size();
		out.push_back(Trim(s.substr(at, c - at)));
		at = c + 1;
	}
	return out;
}

static bool ReadHead(SOCKET s, std::string &head)
{
	ULONGLONG until = GetTickCount64() + kHandshakeMs;
	while (head.size() < kMaxHead) {
		ULONGLONG now = GetTickCount64();
		if (now >= until) return false;
		DWORD left = (DWORD)(until - now);
		setsockopt(s, SOL_SOCKET, SO_RCVTIMEO, (const char *)&left, sizeof left);
		char buf[1024];
		int k = recv(s, buf, sizeof buf, 0);
		if (k <= 0) return false;
		head.append(buf, (size_t)k);
		size_t end = head.find("\r\n\r\n");
		// Nothing may follow yet: a client sends its first frame after the answer.
		if (end != std::string::npos) return end + 4 == head.size() && head.size() <= kMaxHead;
	}
	return false;
}

/** 101 with the key to answer, or the status to refuse with. */
static int Check(const std::string &head, std::string &key)
{
	size_t at = head.find("\r\n");
	if (head.substr(0, at) != "GET / HTTP/1.1") return 400;
	std::map<std::string, std::string> h;
	for (at += 2; at < head.size() - 2; ) {
		size_t end = head.find("\r\n", at), colon = head.find(':', at);
		if (colon == std::string::npos || colon > end) return 400;
		std::string name = Lower(head.substr(at, colon - at));
		if (!h.insert(std::make_pair(name, Trim(head.substr(colon + 1, end - colon - 1)))).second) return 400;
		at = end + 2;
	}
	if (h["host"] != g_host || h["origin"] != kOrigin) return 403;
	bool upgrade = false;
	std::vector<std::string> c = Split(Lower(h["connection"]));
	for (size_t i = 0; i < c.size(); i++) if (c[i] == "upgrade") upgrade = true;
	key = h["sec-websocket-key"];
	if (!upgrade || Lower(h["upgrade"]) != "websocket" || h["sec-websocket-version"] != "13" || key.size() != 24) return 400;
	// The token comes as the second subprotocol: a page cannot set another header, and an address gets into logs.
	std::vector<std::string> p = Split(h["sec-websocket-protocol"]);
	if (p.size() != 2 || p[0] != kProtocol || !SameToken(p[1])) return 403;
	return 101;
}

static DWORD WINAPI ConnectionThread(void *arg)
{
	SOCKET s = (SOCKET)arg;
	DWORD sendMs = kHandshakeMs;
	setsockopt(s, SOL_SOCKET, SO_SNDTIMEO, (const char *)&sendMs, sizeof sendMs);
	std::string head, key;
	int status = ReadHead(s, head) ? Check(head, key) : 400;
	if (status == 101 && InterlockedCompareExchange(&g_connected, 1, 0) != 0) status = 409;
	std::string a;
	if (status == 101) {
		BYTE d[20];
		Sha1(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11", d);
		a = "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: "
			+ Base64(d, 20) + "\r\nSec-WebSocket-Protocol: " + kProtocol + "\r\n\r\n";
	} else {
		a = "HTTP/1.1 " + std::string(status == 403 ? "403 Forbidden" : status == 409 ? "409 Conflict" : "400 Bad Request")
			+ "\r\nConnection: close\r\nContent-Length: 0\r\n\r\n";
	}
	bool sent = SendAll(s, (const BYTE *)a.data(), a.size());
	if (status == 101) {
		g_socket = s;
		if (!sent) Finish(0, EXIT_FRONT_CLOSED);
		DWORD none = 0, one = 1;
		sendMs = 30000;
		setsockopt(s, SOL_SOCKET, SO_RCVTIMEO, (const char *)&none, sizeof none);
		setsockopt(s, SOL_SOCKET, SO_SNDTIMEO, (const char *)&sendMs, sizeof sendMs);
		setsockopt(s, IPPROTO_TCP, TCP_NODELAY, (const char *)&one, sizeof one);
		InterlockedDecrement(&g_handshakes);
		ReadMessages();
	}
	shutdown(s, SD_SEND);
	closesocket(s);
	InterlockedDecrement(&g_handshakes);
	return 0;
}

// --- start ---------------------------------------------------------------------

/** Everything this window says is said before the first connection: a window with text selected would hold it up. */
static void Say(const char *en, const char *zh) { printf("%s\n%s\n\n", en, zh); fflush(stdout); }

static int Stop(const char *en, const char *zh, DWORD error)
{
	Say(en, zh);
	if (error) printf("Windows error %lu\n", error);
	if (_isatty(_fileno(stdin))) { printf("Enter / 回车\n"); fflush(stdout); getchar(); }
	return EXIT_PROTOCOL;
}

static bool MakeToken()
{
	// By its full path: this program runs from the downloads folder, where anything may lie beside it.
	HMODULE lib = LoadLibraryExW(L"bcrypt.dll", NULL, LOAD_LIBRARY_SEARCH_SYSTEM32);
	typedef LONG (WINAPI *Gen)(void *, PUCHAR, ULONG, ULONG);
	Gen gen = lib ? (Gen)(void *)GetProcAddress(lib, "BCryptGenRandom") : NULL;
	BYTE r[32];
	if (!gen || gen(NULL, r, sizeof r, BCRYPT_USE_SYSTEM_PREFERRED_RNG) != 0) return false;
	for (size_t i = 0; i < sizeof r; i++) { g_token += "0123456789abcdef"[r[i] >> 4]; g_token += "0123456789abcdef"[r[i] & 15]; }
	return true;
}

/** Windows on Arm runs this x64 program, but Rockchip has no driver for it. */
static bool OnArm()
{
	typedef BOOL (WINAPI *Is)(HANDLE, USHORT *, USHORT *);
	Is is = (Is)(void *)GetProcAddress(GetModuleHandleW(L"kernel32.dll"), "IsWow64Process2");
	USHORT process = 0, native = 0;
	return is && is(GetCurrentProcess(), &process, &native) && native == 0xAA64;
}

int main(int argc, char **argv)
{
	SetConsoleOutputCP(CP_UTF8);
	bool browser = true;
	if (argc == 2 && !strcmp(argv[1], "--no-browser")) browser = false;
	else if (argc != 1) { fprintf(stderr, "flash-helper takes no argument but --no-browser.\n"); return EXIT_ARGUMENTS; }
	SetDefaultDllDirectories(LOAD_LIBRARY_SEARCH_SYSTEM32);
	SetConsoleTitleW(L"EDK2 Webflash USB helper");
	if (OnArm()) return Stop("Windows on Arm cannot be used: Rockchip has no driver for it.", "Windows on Arm 无法使用：瑞芯微没有它的驱动。", 0);

	DWORD idle = kIdleMs;
#ifdef TEST_ORIGIN
	printf("TEST BUILD for %s\n", kOrigin);
	const char *ms = getenv("FLASH_HELPER_IDLE_MS");
	if (ms && atoi(ms) > 0) idle = (DWORD)atoi(ms);
#endif

	WSADATA wsa;
	int e = WSAStartup(MAKEWORD(2, 2), &wsa);
	if (e) return Stop("The network functions of Windows did not start.", "Windows 网络功能没有启动。", (DWORD)e);
	SOCKET l = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
	SetHandleInformation((HANDLE)l, HANDLE_FLAG_INHERIT, 0);
	BOOL yes = TRUE;
	setsockopt(l, SOL_SOCKET, SO_EXCLUSIVEADDRUSE, (const char *)&yes, sizeof yes);
	sockaddr_in a;
	memset(&a, 0, sizeof a);
	a.sin_family = AF_INET;
	a.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
	a.sin_port = 0;
	int len = sizeof a;
	if (l == INVALID_SOCKET || bind(l, (sockaddr *)&a, sizeof a) || listen(l, 8) || getsockname(l, (sockaddr *)&a, &len))
		return Stop("No local port could be opened.", "无法打开本机端口。", (DWORD)WSAGetLastError());
	InitializeCriticalSection(&g_sending);
	g_answer = Answer;
	g_request = CreateEventA(NULL, FALSE, FALSE, NULL);
	HANDLE work = g_request ? CreateThread(NULL, 0, WorkThread, NULL, 0, NULL) : NULL;
	if (!work || !MakeToken()) return Stop("The helper could not start.", "助手无法启动。", GetLastError());

	char port[8];
	snprintf(port, sizeof port, "%u", (unsigned)ntohs(a.sin_port));
	g_host = std::string("127.0.0.1:") + port;
	std::string url = std::string(kOrigin) + kPage + port + "," + g_token;
	Say("EDK2 Webflash USB helper. Keep this window open while you write; it closes with the page.",
		"EDK2 网页刷写 USB 助手。写入时请保持此窗口打开；关闭网页后它会自动退出。");
	Say("The page opens by itself. If it opens in another browser, copy this address to Chrome or Edge:",
		"网页会自动打开。如果打开的不是 Chrome 或 Edge，请把这个地址复制过去：");
	printf("%s\n", url.c_str());
	fflush(stdout);
	if (browser) {
		CoInitializeEx(NULL, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE);
		ShellExecuteA(NULL, "open", url.c_str(), NULL, NULL, SW_SHOWNORMAL);
	}

	ULONGLONG start = GetTickCount64();
	for (;;) {
		fd_set r;
		FD_ZERO(&r);
		FD_SET(l, &r);
		timeval wait = { 0, 250000 };
		int k = select(0, &r, NULL, NULL, &wait);
		if (!g_connected && GetTickCount64() - start > idle) End(EXIT_FRONT_CLOSED);
		if (k <= 0) { if (k < 0) Sleep(250); continue; }
		SOCKET s = accept(l, NULL, NULL);
		if (s == INVALID_SOCKET) continue;
		// A few at once: a browser may open a connection ahead of its request, and one that says nothing must not hold up the rest.
		if (InterlockedIncrement(&g_handshakes) > kMaxHandshakes) { InterlockedDecrement(&g_handshakes); closesocket(s); continue; }
		HANDLE th = CreateThread(NULL, 0, ConnectionThread, (void *)s, 0, NULL);
		if (th) CloseHandle(th); else { InterlockedDecrement(&g_handshakes); closesocket(s); }
	}
}
