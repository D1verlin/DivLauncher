package ru.diverlin.divstatus;

import org.slf4j.Logger;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;

/**
 * Simple, zero-dependency TOML reader/writer for {@code config/divstatus-server.toml}.
 */
public record DivStatusConfig(
        String endpoint,
        String packId,
        String token,
        int intervalSeconds
) {
    public static final String DEFAULT_ENDPOINT = "https://mcauth.diverlin.ru/api/server-status/report";
    public static final String DEFAULT_PACK_ID = "createnew";
    public static final String DEFAULT_TOKEN = "";
    public static final int DEFAULT_INTERVAL_SECONDS = 15;
    public static final int MIN_INTERVAL_SECONDS = 5;

    private static final String DEFAULT_TOML = """
            # DivStatus server-side status reporter configuration
            endpoint = "https://mcauth.diverlin.ru/api/server-status/report"
            packId = "createnew"
            token = ""
            intervalSeconds = 15
            """;

    public static DivStatusConfig loadOrCreate(Path configPath, Logger logger) {
        try {
            if (Files.notExists(configPath)) {
                Path parent = configPath.getParent();
                if (parent != null) {
                    Files.createDirectories(parent);
                }
                Files.writeString(configPath, DEFAULT_TOML, StandardCharsets.UTF_8);
                logger.info("[DivStatus] Created default config at {}", configPath);
                return new DivStatusConfig(DEFAULT_ENDPOINT, DEFAULT_PACK_ID, DEFAULT_TOKEN, DEFAULT_INTERVAL_SECONDS);
            }

            String endpoint = DEFAULT_ENDPOINT;
            String packId = DEFAULT_PACK_ID;
            String token = DEFAULT_TOKEN;
            int intervalSeconds = DEFAULT_INTERVAL_SECONDS;

            List<String> lines = Files.readAllLines(configPath, StandardCharsets.UTF_8);
            for (String rawLine : lines) {
                String line = stripComment(rawLine).trim();
                if (line.isEmpty() || line.startsWith("[")) {
                    continue;
                }
                int eq = line.indexOf('=');
                if (eq <= 0) {
                    continue;
                }
                String key = line.substring(0, eq).trim();
                String value = line.substring(eq + 1).trim();

                switch (key) {
                    case "endpoint" -> endpoint = unquote(value);
                    case "packId" -> packId = unquote(value);
                    case "token" -> token = unquote(value);
                    case "intervalSeconds" -> {
                        try {
                            int parsed = Integer.parseInt(unquote(value));
                            intervalSeconds = Math.max(MIN_INTERVAL_SECONDS, parsed);
                        } catch (NumberFormatException e) {
                            logger.warn("[DivStatus] Invalid intervalSeconds value '{}', using default {}", value, DEFAULT_INTERVAL_SECONDS);
                        }
                    }
                    default -> {
                        // Ignore unknown keys
                    }
                }
            }

            return new DivStatusConfig(endpoint.trim(), packId.trim(), token.trim(), intervalSeconds);
        } catch (IOException e) {
            logger.error("[DivStatus] Failed to read or create config at {}: {}", configPath, e.getMessage());
            return new DivStatusConfig(DEFAULT_ENDPOINT, DEFAULT_PACK_ID, DEFAULT_TOKEN, DEFAULT_INTERVAL_SECONDS);
        }
    }

    private static String stripComment(String line) {
        boolean inDouble = false;
        boolean inSingle = false;
        boolean escaped = false;
        for (int i = 0; i < line.length(); i++) {
            char c = line.charAt(i);
            if (escaped) {
                escaped = false;
                continue;
            }
            if (c == '\\' && inDouble) {
                escaped = true;
                continue;
            }
            if (c == '"' && !inSingle) {
                inDouble = !inDouble;
            } else if (c == '\'' && !inDouble) {
                inSingle = !inSingle;
            } else if (c == '#' && !inDouble && !inSingle) {
                return line.substring(0, i);
            }
        }
        return line;
    }

    private static String unquote(String value) {
        if (value.length() >= 2) {
            char first = value.charAt(0);
            char last = value.charAt(value.length() - 1);
            if ((first == '"' && last == '"') || (first == '\'' && last == '\'')) {
                String inner = value.substring(1, value.length() - 1);
                if (first == '"') {
                    return inner.replace("\\\"", "\"").replace("\\\\", "\\");
                }
                return inner;
            }
        }
        return value;
    }
}
