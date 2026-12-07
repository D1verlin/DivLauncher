package ru.diverlin.divstatus;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.server.players.PlayerList;
import org.slf4j.Logger;

import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLSocketFactory;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.Inet6Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.SocketAddress;
import java.net.URI;
import java.net.URL;
import java.net.UnknownHostException;
import java.nio.charset.StandardCharsets;
import java.security.NoSuchAlgorithmException;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.Consumer;

/**
 * Periodically snapshots server metrics on the server tick thread and pushes them
 * asynchronously via an IPv4-first {@link HttpURLConnection}/{@link HttpsURLConnection}
 * client so hosts with broken IPv6 routing work without JVM flags.
 */
public final class StatusReporter {
    private static final int CONNECT_TIMEOUT_MS = 5_000;
    private static final int READ_TIMEOUT_MS = 8_000;
    private static final int TCP_TEST_TIMEOUT_MS = 5_000;
    private static final int IPV6_PROBE_TIMEOUT_MS = 2_500;
    private static final String USER_AGENT = "DivStatus/1.0.2";

    private static final SSLSocketFactory IPV4_FIRST_SSL_SOCKET_FACTORY = createIPv4FirstSSLSocketFactory();

    private final DivStatusConfig config;
    private final URI endpointUri;
    private final Logger logger;
    private final ScheduledExecutorService scheduler;
    private final ExecutorService httpExecutor;
    private final AtomicBoolean active = new AtomicBoolean(false);
    private final AtomicBoolean inFlight = new AtomicBoolean(false);
    private final AtomicBoolean firstSuccessLogged = new AtomicBoolean(false);
    private final AtomicInteger consecutiveFailures = new AtomicInteger(0);
    private final AtomicLong successCount = new AtomicLong(0);
    private final AtomicLong failCount = new AtomicLong(0);

    private volatile MinecraftServer serverRef;
    private volatile Instant lastSuccessAt;
    private volatile int lastStatusCode = 0;
    private volatile String lastError;

    public StatusReporter(DivStatusConfig config, URI endpointUri, Logger logger) {
        this.config = config;
        this.endpointUri = endpointUri;
        this.logger = logger;

        this.scheduler = Executors.newSingleThreadScheduledExecutor(r -> {
            Thread t = new Thread(r, "DivStatus-Scheduler");
            t.setDaemon(true);
            return t;
        });
        this.httpExecutor = Executors.newSingleThreadExecutor(r -> {
            Thread t = new Thread(r, "DivStatus-Http");
            t.setDaemon(true);
            return t;
        });
    }

    public void start(MinecraftServer server) {
        if (!active.compareAndSet(false, true)) {
            return;
        }
        this.serverRef = server;
        long interval = config.intervalSeconds();
        scheduler.scheduleAtFixedRate(
                () -> triggerSnapshot(server),
                interval,
                interval,
                TimeUnit.SECONDS
        );
        logger.info("[DivStatus] Status reporting started (packId='{}', interval={}s, endpoint='{}')",
                config.packId(), interval, endpointUri);
    }

    public void stop() {
        active.set(false);
        scheduler.shutdownNow();
        httpExecutor.shutdownNow();
    }

    public boolean isActive() {
        return active.get();
    }

    public Instant getLastSuccessAt() {
        return lastSuccessAt;
    }

    public int getLastStatusCode() {
        return lastStatusCode;
    }

    public String getLastError() {
        return lastError;
    }

    public long getSuccessCount() {
        return successCount.get();
    }

    public long getFailCount() {
        return failCount.get();
    }

    public void runDiagnosticTest(Consumer<String> reply) {
        runDiagnosticTest(this.serverRef, this.config, this.endpointUri, this, reply);
    }

    public static void runDiagnosticTest(
            MinecraftServer server,
            DivStatusConfig config,
            URI endpointUri,
            StatusReporter reporter,
            Consumer<String> reply
    ) {
        Thread diagThread = new Thread(() -> {
            try {
                reply.accept("[DivStatus] === Diagnostic Test Started ===");

                // 1. Config summary
                reply.accept("[DivStatus] [1/4] Config:");
                reply.accept("  endpoint: " + (config.endpoint().isEmpty() ? "(empty)" : config.endpoint()));
                reply.accept("  packId: " + (config.packId().isEmpty() ? "(empty)" : config.packId()));
                reply.accept("  token: " + maskToken(config.token()));
                reply.accept("  intervalSeconds: " + config.intervalSeconds());

                if (endpointUri == null || endpointUri.getHost() == null || endpointUri.getHost().isBlank()) {
                    reply.accept("[DivStatus] ERROR: Endpoint URL is invalid or missing a host. Cannot continue.");
                    return;
                }

                String host = endpointUri.getHost();
                int port = endpointUri.getPort();
                if (port <= 0) {
                    port = "https".equalsIgnoreCase(endpointUri.getScheme()) ? 443 : 80;
                }

                // 2. DNS resolution
                reply.accept("[DivStatus] [2/4] DNS resolution for " + host + ":");
                List<Inet4Address> ipv4List = new ArrayList<>();
                List<Inet6Address> ipv6List = new ArrayList<>();
                long dnsStart = System.nanoTime();
                try {
                    InetAddress[] addresses = InetAddress.getAllByName(host);
                    long dnsMs = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - dnsStart);
                    for (InetAddress addr : addresses) {
                        if (addr instanceof Inet4Address v4) {
                            ipv4List.add(v4);
                        } else if (addr instanceof Inet6Address v6) {
                            ipv6List.add(v6);
                        }
                    }
                    reply.accept("  Resolved " + addresses.length + " address(es) in " + dnsMs + "ms:");
                    reply.accept("  IPv4 (" + ipv4List.size() + "): " + formatAddresses(ipv4List));
                    reply.accept("  IPv6 (" + ipv6List.size() + "): " + formatAddresses(ipv6List));
                } catch (Exception e) {
                    long dnsMs = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - dnsStart);
                    reply.accept("  DNS FAILED in " + dnsMs + "ms: " + formatException(e));
                    return;
                }

                // 3. Raw TCP connect test
                reply.accept("[DivStatus] [3/4] Raw TCP connect test (port " + port + "):");
                if (!ipv4List.isEmpty()) {
                    Inet4Address ipv4 = ipv4List.get(0);
                    long tcpStart = System.nanoTime();
                    try (Socket socket = new Socket()) {
                        socket.connect(new InetSocketAddress(ipv4, port), TCP_TEST_TIMEOUT_MS);
                        long tcpMs = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - tcpStart);
                        reply.accept("  IPv4 TCP " + ipv4.getHostAddress() + ":" + port + " -> OK (" + tcpMs + "ms)");
                    } catch (Exception e) {
                        long tcpMs = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - tcpStart);
                        reply.accept("  IPv4 TCP " + ipv4.getHostAddress() + ":" + port + " -> FAILED in " + tcpMs + "ms: " + formatException(e));
                    }
                } else {
                    reply.accept("  IPv4 TCP -> SKIPPED (no A records returned)");
                }

                if (!ipv6List.isEmpty()) {
                    Inet6Address ipv6 = ipv6List.get(0);
                    long tcp6Start = System.nanoTime();
                    try (Socket socket = new Socket()) {
                        socket.connect(new InetSocketAddress(ipv6, port), IPV6_PROBE_TIMEOUT_MS);
                        long tcp6Ms = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - tcp6Start);
                        reply.accept("  IPv6 TCP [" + ipv6.getHostAddress() + "]:" + port + " -> OK (" + tcp6Ms + "ms)");
                    } catch (Exception e) {
                        long tcp6Ms = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - tcp6Start);
                        reply.accept("  IPv6 TCP [" + ipv6.getHostAddress() + "]:" + port + " -> FAILED in " + tcp6Ms + "ms (" + formatException(e) + ")");
                        reply.accept("  Note: IPv6 appears unreachable from this host; DivStatus automatically connects over IPv4 first.");
                    }
                }

                // 4. Live HTTP POST report (IPv4-first)
                reply.accept("[DivStatus] [4/4] Live HTTP POST to " + endpointUri + ":");
                StatusSnapshot snapshot = captureSnapshotSafely(server, config.packId());
                String payload = toJson(snapshot);

                long httpStart = System.nanoTime();
                try {
                    HttpResult response = postJson(endpointUri, config.token(), payload);
                    long httpMs = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - httpStart);
                    int status = response.statusCode();
                    String body = sanitizeBody(response.body(), 300);

                    reply.accept("  HTTP " + status + " in " + httpMs + "ms");
                    reply.accept("  Response body: " + (body.isEmpty() ? "(empty)" : body));

                    if (reporter != null) {
                        reporter.lastStatusCode = status;
                        if (status >= 200 && status < 300) {
                            reporter.recordSuccess(status);
                        } else {
                            reporter.failCount.incrementAndGet();
                            reporter.lastError = "HTTP " + status + (body.isEmpty() ? "" : ": " + body);
                        }
                    }
                } catch (Exception e) {
                    long httpMs = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - httpStart);
                    String err = formatException(e);
                    reply.accept("  HTTP POST FAILED in " + httpMs + "ms: " + err);
                    if (reporter != null) {
                        reporter.failCount.incrementAndGet();
                        reporter.lastError = err;
                    }
                }

                reply.accept("[DivStatus] === Diagnostic Test Finished ===");
            } catch (Throwable t) {
                reply.accept("[DivStatus] Diagnostic test aborted unexpectedly: " + formatException(t));
            }
        }, "DivStatus-Diagnostic");
        diagThread.setDaemon(true);
        diagThread.start();
    }

    private void triggerSnapshot(MinecraftServer server) {
        if (!active.get() || !server.isRunning() || server.isStopped()) {
            return;
        }
        if (!inFlight.compareAndSet(false, true)) {
            return;
        }
        try {
            server.execute(() -> {
                if (!active.get() || !server.isRunning() || server.isStopped()) {
                    inFlight.set(false);
                    return;
                }
                StatusSnapshot snapshot;
                try {
                    snapshot = captureSnapshotOnTickThread(server, config.packId());
                } catch (Throwable t) {
                    inFlight.set(false);
                    logger.debug("[DivStatus] Failed to capture server snapshot: {}", t.getMessage());
                    return;
                }

                try {
                    httpExecutor.execute(() -> sendSnapshot(snapshot));
                } catch (Throwable t) {
                    inFlight.set(false);
                }
            });
        } catch (Throwable t) {
            inFlight.set(false);
        }
    }

    private static StatusSnapshot captureSnapshotSafely(MinecraftServer server, String packId) {
        if (server == null || !server.isRunning() || server.isStopped()) {
            return new StatusSnapshot(packId, 0, 0, 20.0, 0.0, List.of());
        }
        CompletableFuture<StatusSnapshot> future = new CompletableFuture<>();
        try {
            server.execute(() -> {
                try {
                    future.complete(captureSnapshotOnTickThread(server, packId));
                } catch (Throwable t) {
                    future.completeExceptionally(t);
                }
            });
            return future.get(3, TimeUnit.SECONDS);
        } catch (Exception e) {
            return new StatusSnapshot(packId, 0, 0, 20.0, 0.0, List.of());
        }
    }

    public static StatusSnapshot captureSnapshotOnTickThread(MinecraftServer server, String packId) {
        long[] tickTimes = server.getTickTimesNanos();
        long sum = 0L;
        int count = 0;
        if (tickTimes != null) {
            for (long nanos : tickTimes) {
                if (nanos > 0L) {
                    sum += nanos;
                    count++;
                }
            }
        }

        double rawMspt = count > 0 ? (sum / (double) count) / 1_000_000.0 : 0.0;
        double rawTps = count > 0 ? Math.min(20.0, 1000.0 / Math.max(rawMspt, 1e-6)) : 20.0;
        double mspt = roundTwoDecimals(rawMspt);
        double tps = roundTwoDecimals(rawTps);

        PlayerList playerList = server.getPlayerList();
        int playersOnline = 0;
        int maxPlayers = 0;
        List<PlayerEntry> players = new ArrayList<>();

        if (playerList != null) {
            playersOnline = playerList.getPlayerCount();
            maxPlayers = playerList.getMaxPlayers();
            for (ServerPlayer player : playerList.getPlayers()) {
                String name = player.getGameProfile().getName();
                String uuid = player.getUUID().toString();
                players.add(new PlayerEntry(name != null ? name : "", uuid));
            }
        }

        return new StatusSnapshot(packId, playersOnline, maxPlayers, tps, mspt, players);
    }

    private void sendSnapshot(StatusSnapshot snapshot) {
        try {
            if (!active.get()) {
                return;
            }
            String payload = toJson(snapshot);
            HttpResult response = postJson(endpointUri, config.token(), payload);
            int status = response.statusCode();
            this.lastStatusCode = status;

            if (status >= 200 && status < 300) {
                recordSuccess(status);
            } else {
                String bodySnippet = sanitizeBody(response.body(), 200);
                String reason = "HTTP " + status + (bodySnippet.isEmpty() ? "" : ": " + bodySnippet);
                handleFailure(reason, true);
            }
        } catch (Exception e) {
            handleFailure(formatException(e), false);
        } finally {
            inFlight.set(false);
        }
    }

    private static HttpResult postJson(URI uri, String token, String payload) throws IOException {
        boolean isHttps = "https".equalsIgnoreCase(uri.getScheme());
        URL targetUrl;
        String originalHostHeader = null;

        if (isHttps) {
            targetUrl = uri.toURL();
        } else {
            InetAddress resolved = resolveIPv4First(uri.getHost());
            String hostLiteral = resolved instanceof Inet6Address
                    ? "[" + resolved.getHostAddress() + "]"
                    : resolved.getHostAddress();
            int port = uri.getPort();
            String portPart = port > 0 ? ":" + port : "";
            String path = (uri.getRawPath() == null || uri.getRawPath().isEmpty()) ? "/" : uri.getRawPath();
            String query = uri.getRawQuery() != null ? "?" + uri.getRawQuery() : "";
            targetUrl = URI.create(uri.getScheme() + "://" + hostLiteral + portPart + path + query).toURL();
            originalHostHeader = port > 0 ? uri.getHost() + ":" + port : uri.getHost();
        }

        HttpURLConnection conn = (HttpURLConnection) targetUrl.openConnection();
        try {
            if (conn instanceof HttpsURLConnection httpsConn) {
                httpsConn.setSSLSocketFactory(IPV4_FIRST_SSL_SOCKET_FACTORY);
            }
            conn.setRequestMethod("POST");
            conn.setConnectTimeout(CONNECT_TIMEOUT_MS);
            conn.setReadTimeout(READ_TIMEOUT_MS);
            conn.setDoOutput(true);
            conn.setRequestProperty("Content-Type", "application/json; charset=utf-8");
            conn.setRequestProperty("User-Agent", USER_AGENT);
            if (originalHostHeader != null) {
                conn.setRequestProperty("Host", originalHostHeader);
            }
            if (token != null && !token.isEmpty()) {
                conn.setRequestProperty("Authorization", "Bearer " + token);
            }

            byte[] payloadBytes = payload.getBytes(StandardCharsets.UTF_8);
            conn.setFixedLengthStreamingMode(payloadBytes.length);
            try (OutputStream os = conn.getOutputStream()) {
                os.write(payloadBytes);
            }

            int status = conn.getResponseCode();
            InputStream stream = (status >= 200 && status < 400) ? conn.getInputStream() : conn.getErrorStream();
            String body = "";
            if (stream != null) {
                try (InputStream in = stream) {
                    body = new String(in.readAllBytes(), StandardCharsets.UTF_8);
                }
            }
            return new HttpResult(status, body);
        } finally {
            conn.disconnect();
        }
    }

    private static InetAddress resolveIPv4First(String host) throws UnknownHostException {
        InetAddress[] addresses = InetAddress.getAllByName(host);
        for (InetAddress addr : addresses) {
            if (addr instanceof Inet4Address) {
                return addr;
            }
        }
        return addresses[0];
    }

    private static SSLSocketFactory createIPv4FirstSSLSocketFactory() {
        try {
            return new IPv4FirstSSLSocketFactory(SSLContext.getDefault().getSocketFactory(), CONNECT_TIMEOUT_MS);
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("Default SSLContext unavailable", e);
        }
    }

    /**
     * {@link SSLSocketFactory} that always resolves and connects over IPv4 first
     * (falling back to IPv6 only when no A record exists) while preserving TLS SNI
     * and standard X.509 hostname verification.
     */
    private static final class IPv4FirstSSLSocketFactory extends SSLSocketFactory {
        private final SSLSocketFactory delegate;
        private final int connectTimeoutMs;

        private IPv4FirstSSLSocketFactory(SSLSocketFactory delegate, int connectTimeoutMs) {
            this.delegate = delegate;
            this.connectTimeoutMs = connectTimeoutMs;
        }

        @Override
        public String[] getDefaultCipherSuites() {
            return delegate.getDefaultCipherSuites();
        }

        @Override
        public String[] getSupportedCipherSuites() {
            return delegate.getSupportedCipherSuites();
        }

        @Override
        public Socket createSocket() {
            // HttpsURLConnection calls the no-arg createSocket(), connects it, and then
            // wraps the connected plain socket via createSocket(Socket, host, port, true).
            return new IPv4FirstPlainSocket();
        }

        @Override
        public Socket createSocket(Socket s, String host, int port, boolean autoClose) throws IOException {
            return delegate.createSocket(s, host, port, autoClose);
        }

        @Override
        public Socket createSocket(String host, int port) throws IOException {
            Socket plain = new Socket();
            try {
                InetAddress addr = resolveIPv4First(host);
                plain.connect(new InetSocketAddress(addr, port), connectTimeoutMs);
                return delegate.createSocket(plain, host, port, true);
            } catch (IOException e) {
                closeQuietly(plain);
                throw e;
            }
        }

        @Override
        public Socket createSocket(String host, int port, InetAddress localHost, int localPort) throws IOException {
            Socket plain = new Socket();
            try {
                plain.bind(new InetSocketAddress(localHost, localPort));
                InetAddress addr = resolveIPv4First(host);
                plain.connect(new InetSocketAddress(addr, port), connectTimeoutMs);
                return delegate.createSocket(plain, host, port, true);
            } catch (IOException e) {
                closeQuietly(plain);
                throw e;
            }
        }

        @Override
        public Socket createSocket(InetAddress host, int port) throws IOException {
            return delegate.createSocket(host, port);
        }

        @Override
        public Socket createSocket(InetAddress address, int port, InetAddress localAddress, int localPort) throws IOException {
            return delegate.createSocket(address, port, localAddress, localPort);
        }

        private static void closeQuietly(Socket socket) {
            try {
                socket.close();
            } catch (IOException ignored) {
                // Ignore close failure while propagating original exception
            }
        }
    }

    /**
     * Plain {@link Socket} whose {@link #connect(SocketAddress, int)} re-resolves
     * hostname endpoints preferring IPv4 before connecting.
     */
    private static final class IPv4FirstPlainSocket extends Socket {
        @Override
        public void connect(SocketAddress endpoint) throws IOException {
            connect(endpoint, 0);
        }

        @Override
        public void connect(SocketAddress endpoint, int timeout) throws IOException {
            if (endpoint instanceof InetSocketAddress isa) {
                String host = isa.getHostString();
                if (host != null && !host.isEmpty()) {
                    InetAddress addr = resolveIPv4First(host);
                    super.connect(new InetSocketAddress(addr, isa.getPort()), timeout);
                    return;
                }
            }
            super.connect(endpoint, timeout);
        }
    }

    private void recordSuccess(int status) {
        this.lastSuccessAt = Instant.now();
        this.lastError = null;
        this.successCount.incrementAndGet();

        int prevFailures = consecutiveFailures.getAndSet(0);
        if (firstSuccessLogged.compareAndSet(false, true)) {
            logger.info("[DivStatus] Connected! First status report accepted (HTTP {})", status);
        } else if (prevFailures > 0) {
            logger.info("[DivStatus] Status reporting recovered after {} failed attempt(s) (HTTP {}).", prevFailures, status);
        }
    }

    private void handleFailure(String reason, boolean isHttpStatusError) {
        if (!active.get()) {
            return;
        }
        this.lastError = reason;
        this.failCount.incrementAndGet();
        int failures = consecutiveFailures.incrementAndGet();
        if (failures == 1) {
            logger.warn("[DivStatus] Failed to report server status ({}). Subsequent transient errors will be throttled.", reason);
        } else if (failures % 20 == 0 || (isHttpStatusError && failures <= 3)) {
            logger.warn("[DivStatus] Still unable to report server status after {} consecutive attempts ({}).", failures, reason);
        } else {
            logger.debug("[DivStatus] Status report attempt #{} failed: {}", failures, reason);
        }
    }

    public static String maskToken(String token) {
        if (token == null || token.isEmpty()) {
            return "(empty)";
        }
        int len = token.length();
        if (len <= 8) {
            return "present (len=" + len + ", ****)";
        }
        return "present (len=" + len + ", " + token.substring(0, 4) + "..." + token.substring(len - 4) + ")";
    }

    private static String formatAddresses(List<? extends InetAddress> list) {
        if (list.isEmpty()) {
            return "(none)";
        }
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < list.size(); i++) {
            if (i > 0) sb.append(", ");
            sb.append(list.get(i).getHostAddress());
        }
        return sb.toString();
    }

    private static String sanitizeBody(String body, int maxLen) {
        if (body == null || body.isBlank()) {
            return "";
        }
        String clean = body.replace('\r', ' ').replace('\n', ' ').trim();
        if (clean.length() > maxLen) {
            return clean.substring(0, maxLen) + "...";
        }
        return clean;
    }

    private static String formatException(Throwable t) {
        StringBuilder sb = new StringBuilder(t.getClass().getSimpleName());
        if (t.getMessage() != null && !t.getMessage().isBlank()) {
            sb.append(": ").append(t.getMessage());
        }
        Throwable cause = t.getCause();
        if (cause != null && cause != t) {
            sb.append(" (caused by ").append(cause.getClass().getSimpleName());
            if (cause.getMessage() != null && !cause.getMessage().isBlank()) {
                sb.append(": ").append(cause.getMessage());
            }
            sb.append(")");
        }
        return sb.toString();
    }

    private static double roundTwoDecimals(double value) {
        return Math.round(value * 100.0) / 100.0;
    }

    private static String toJson(StatusSnapshot snapshot) {
        JsonObject root = new JsonObject();
        root.addProperty("packId", snapshot.packId());
        root.addProperty("playersOnline", snapshot.playersOnline());
        root.addProperty("maxPlayers", snapshot.maxPlayers());
        root.addProperty("tps", snapshot.tps());
        root.addProperty("mspt", snapshot.mspt());

        JsonArray playersArray = new JsonArray();
        for (PlayerEntry player : snapshot.players()) {
            JsonObject p = new JsonObject();
            p.addProperty("name", player.name());
            p.addProperty("uuid", player.uuid());
            playersArray.add(p);
        }
        root.add("players", playersArray);
        return root.toString();
    }

    private record HttpResult(int statusCode, String body) {}

    public record PlayerEntry(String name, String uuid) {}

    public record StatusSnapshot(
            String packId,
            int playersOnline,
            int maxPlayers,
            double tps,
            double mspt,
            List<PlayerEntry> players
    ) {}
}
