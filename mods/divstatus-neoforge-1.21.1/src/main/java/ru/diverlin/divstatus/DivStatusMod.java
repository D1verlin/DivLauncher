package ru.diverlin.divstatus;

import com.mojang.logging.LogUtils;
import net.minecraft.server.MinecraftServer;
import net.neoforged.bus.api.SubscribeEvent;
import net.neoforged.fml.common.Mod;
import net.neoforged.fml.loading.FMLPaths;
import net.neoforged.neoforge.common.NeoForge;
import net.neoforged.neoforge.event.RegisterCommandsEvent;
import net.neoforged.neoforge.event.server.ServerStartedEvent;
import net.neoforged.neoforge.event.server.ServerStartingEvent;
import net.neoforged.neoforge.event.server.ServerStoppingEvent;
import org.slf4j.Logger;

import java.net.URI;
import java.nio.file.Path;

@Mod(DivStatusMod.MOD_ID)
public final class DivStatusMod {
    public static final String MOD_ID = "divstatus";
    private static final String CONFIG_FILE_NAME = "divstatus-server.toml";
    private static final Logger LOGGER = LogUtils.getLogger();

    private volatile DivStatusConfig config;
    private volatile StatusReporter reporter;

    public DivStatusMod() {
        NeoForge.EVENT_BUS.register(this);
    }

    public DivStatusConfig getConfig() {
        return this.config;
    }

    public StatusReporter getReporter() {
        return this.reporter;
    }

    @SubscribeEvent
    public void onRegisterCommands(RegisterCommandsEvent event) {
        DivStatusCommand.register(event.getDispatcher(), this);
    }

    @SubscribeEvent
    public void onServerStarting(ServerStartingEvent event) {
        Path configPath = FMLPaths.CONFIGDIR.get().resolve(CONFIG_FILE_NAME);
        this.config = DivStatusConfig.loadOrCreate(configPath, LOGGER);
    }

    @SubscribeEvent
    public void onServerStarted(ServerStartedEvent event) {
        startReporterWithCurrentConfig(event.getServer());
    }

    @SubscribeEvent
    public void onServerStopping(ServerStoppingEvent event) {
        stopReporter();
    }

    public synchronized String reloadAndRestart(MinecraftServer server) {
        stopReporter();
        Path configPath = FMLPaths.CONFIGDIR.get().resolve(CONFIG_FILE_NAME);
        this.config = DivStatusConfig.loadOrCreate(configPath, LOGGER);
        return startReporterWithCurrentConfig(server);
    }

    private synchronized String startReporterWithCurrentConfig(MinecraftServer server) {
        stopReporter();

        if (this.config == null) {
            Path configPath = FMLPaths.CONFIGDIR.get().resolve(CONFIG_FILE_NAME);
            this.config = DivStatusConfig.loadOrCreate(configPath, LOGGER);
        }

        if (this.config.token().isEmpty()) {
            String msg = "[DivStatus] 'token' is empty in config/" + CONFIG_FILE_NAME + "; skipping status reporting until configured.";
            LOGGER.warn(msg);
            return msg;
        }
        if (this.config.endpoint().isEmpty() || this.config.packId().isEmpty()) {
            String msg = "[DivStatus] 'endpoint' or 'packId' is empty in config/" + CONFIG_FILE_NAME + "; skipping status reporting.";
            LOGGER.warn(msg);
            return msg;
        }

        URI endpointUri;
        try {
            endpointUri = URI.create(this.config.endpoint());
            String scheme = endpointUri.getScheme();
            if (scheme == null || (!scheme.equalsIgnoreCase("http") && !scheme.equalsIgnoreCase("https"))) {
                String msg = "[DivStatus] Invalid endpoint URL '" + this.config.endpoint() + "' in config/" + CONFIG_FILE_NAME + "; skipping status reporting.";
                LOGGER.warn(msg);
                return msg;
            }
        } catch (IllegalArgumentException e) {
            String msg = "[DivStatus] Malformed endpoint URL '" + this.config.endpoint() + "' in config/" + CONFIG_FILE_NAME + ": " + e.getMessage();
            LOGGER.warn(msg);
            return msg;
        }

        this.reporter = new StatusReporter(this.config, endpointUri, LOGGER);
        this.reporter.start(server);
        return "[DivStatus] Reloaded config and restarted reporter (packId='" + this.config.packId()
                + "', interval=" + this.config.intervalSeconds()
                + "s, endpoint='" + endpointUri
                + "', token=" + StatusReporter.maskToken(this.config.token()) + ").";
    }

    private synchronized void stopReporter() {
        if (this.reporter != null) {
            this.reporter.stop();
            this.reporter = null;
        }
    }
}
