package ru.diverlin.divstatus;

import com.mojang.brigadier.CommandDispatcher;
import net.minecraft.commands.CommandSourceStack;
import net.minecraft.commands.Commands;
import net.minecraft.network.chat.Component;
import net.minecraft.server.MinecraftServer;

import java.net.URI;
import java.time.Duration;
import java.time.Instant;
import java.util.function.Consumer;

/**
 * Registers the {@code /divstatus} server-side diagnostic and management command.
 */
public final class DivStatusCommand {
    private DivStatusCommand() {}

    public static void register(CommandDispatcher<CommandSourceStack> dispatcher, DivStatusMod mod) {
        dispatcher.register(
                Commands.literal("divstatus")
                        .requires(source -> source.hasPermission(2))
                        .executes(ctx -> {
                            ctx.getSource().sendSuccess(
                                    () -> Component.literal("[DivStatus] Usage: /divstatus <test|status|reload>"),
                                    false
                            );
                            return 1;
                        })
                        .then(Commands.literal("test").executes(ctx -> executeTest(ctx.getSource(), mod)))
                        .then(Commands.literal("status").executes(ctx -> executeStatus(ctx.getSource(), mod)))
                        .then(Commands.literal("reload").executes(ctx -> executeReload(ctx.getSource(), mod)))
        );
    }

    private static int executeTest(CommandSourceStack source, DivStatusMod mod) {
        MinecraftServer server = source.getServer();
        Consumer<String> reply = line -> server.execute(() ->
                source.sendSuccess(() -> Component.literal(line), false)
        );

        StatusReporter reporter = mod.getReporter();
        if (reporter != null) {
            reporter.runDiagnosticTest(reply);
        } else {
            DivStatusConfig cfg = mod.getConfig();
            if (cfg == null) {
                source.sendFailure(Component.literal("[DivStatus] Config not loaded yet."));
                return 0;
            }
            URI uri = null;
            try {
                if (!cfg.endpoint().isEmpty()) {
                    uri = URI.create(cfg.endpoint());
                }
            } catch (IllegalArgumentException ignored) {
                // Reported inside diagnostic test
            }
            StatusReporter.runDiagnosticTest(server, cfg, uri, null, reply);
        }
        return 1;
    }

    private static int executeStatus(CommandSourceStack source, DivStatusMod mod) {
        MinecraftServer server = source.getServer();
        DivStatusConfig cfg = mod.getConfig();
        StatusReporter reporter = mod.getReporter();

        String packId = cfg != null ? cfg.packId() : "";
        StatusReporter.StatusSnapshot snapshot = StatusReporter.captureSnapshotOnTickThread(server, packId);

        send(source, "[DivStatus] === Status ===");
        if (cfg != null) {
            send(source, "  Config: packId='" + cfg.packId() + "', interval=" + cfg.intervalSeconds()
                    + "s, token=" + StatusReporter.maskToken(cfg.token()));
            send(source, "  Endpoint: " + (cfg.endpoint().isEmpty() ? "(empty)" : cfg.endpoint()));
        } else {
            send(source, "  Config: (not loaded)");
        }

        send(source, "  Server: TPS=" + snapshot.tps() + ", MSPT=" + snapshot.mspt()
                + "ms, Players=" + snapshot.playersOnline() + "/" + snapshot.maxPlayers());

        if (reporter != null && reporter.isActive()) {
            int lastCode = reporter.getLastStatusCode();
            Instant lastOk = reporter.getLastSuccessAt();
            String lastOkStr = lastOk == null
                    ? "never"
                    : Duration.between(lastOk, Instant.now()).getSeconds() + "s ago (" + lastOk + ")";
            String lastErr = reporter.getLastError();

            send(source, "  Reporter: RUNNING (success=" + reporter.getSuccessCount()
                    + ", fail=" + reporter.getFailCount() + ")");
            send(source, "  Last HTTP status: " + (lastCode > 0 ? lastCode : "none")
                    + " | Last success: " + lastOkStr);
            send(source, "  Last error: " + (lastErr != null ? lastErr : "none"));
        } else {
            send(source, "  Reporter: STOPPED (check config/divstatus-server.toml and run /divstatus reload)");
        }
        return 1;
    }

    private static int executeReload(CommandSourceStack source, DivStatusMod mod) {
        String result = mod.reloadAndRestart(source.getServer());
        send(source, result);
        return 1;
    }

    private static void send(CommandSourceStack source, String text) {
        source.sendSuccess(() -> Component.literal(text), false);
    }
}
