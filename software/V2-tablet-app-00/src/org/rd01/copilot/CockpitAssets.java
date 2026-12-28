package org.rd01.copilot;

import android.content.res.AssetManager;
import android.webkit.WebResourceResponse;
import java.io.IOException;
import java.util.HashMap;
import java.util.Map;

/** WebView calls this off the UI thread. Null authorizes a network request. */
final class CockpitAssets {
    private static final String POLICY = "default-src 'none'; script-src 'self'; style-src 'self'; "
            + "img-src 'self' blob:; media-src 'self' blob:; connect-src 'self'; "
            + "frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
    private static final String BLOCK = "blocked";

    static String route(boolean ours, boolean main, String method, String path) {
        if (!ours || path == null) return BLOCK;
        if (main) return "GET".equals(method) && "/station".equals(path) ? "index.html" : BLOCK;
        if ("GET".equals(method)) {
            if (path.matches("/socal-(h([0-9]|1[0-9]|2[0-4])|b([0-9]|[1-9][0-9]|1[0-9]{2}|2[0-4][0-9]|25[0-5]))[.]bin")) return path.substring(1);
            switch (path) {
                case "/deck-grid.png": case "/deck.css": case "/portrait.webp": case "/deck.mjs":
                case "/style.css": case "/rd01.webp": case "/app.mjs":
                case "/transport.mjs": case "/avc.mjs": case "/game.mjs":
                case "/companion-ui.mjs": case "/blockade.mjs": case "/copilot.mjs": case "/scene.mjs":
                case "/atlas.mjs": case "/star-map.mjs": case "/journey.mjs": case "/routes.mjs": case "/riverside.mjs":
                case "/vehicle-deck.mjs": case "/vehicle-art.mjs": case "/vehicle-assistant.mjs": case "/vehicle.css":
                case "/bench-feed.mjs": case "/drive-data.mjs": case "/bench.mjs": case "/boot-check.mjs": case "/circuit.mjs": case "/guard.mjs":
                case "/vehicle-ui.mjs": case "/driver.mjs": case "/look-plan.mjs": case "/service-model.mjs":
                case "/nav-hud.mjs": case "/nav-scene.mjs": case "/pilot.mjs": case "/map-pack.mjs": case "/nav-worker.mjs": case "/socal.mjs":
                case "/addresses.mjs": case "/socal-addresses.bin":
                case "/nav-hud.css": case "/nav-instruments.png":
                case "/socal-roads.bin": case "/socal-height.bin": case "/socal-city.bin": case "/socal-land.bin":
                case "/vehicle.webp": case "/relief.webp":
                    return path.substring(1);
                case "/api/info": case "/api/station": case "/api/snapshot":
                case "/api/video": case "/api/video/avc":
                    return null;
            }
        } else if ("POST".equals(method)) {
            switch (path) {
                case "/api/station/companion": case "/api/station/mode": case "/api/station/car": case "/api/station/auto":
                case "/api/control/acquire": case "/api/control/renew":
                case "/api/control/command": case "/api/control/release":
                    return null;
            }
        }
        return BLOCK;
    }

    static WebResourceResponse resolve(AssetManager assets, boolean ours, boolean main,
                                       String method, String path) {
        String file = route(ours, main, method, path);
        if (file == null) return null;
        Map<String,String> headers = new HashMap<>();
        headers.put("Cache-Control", "no-store");
        headers.put("Content-Security-Policy", POLICY);
        headers.put("Referrer-Policy", "no-referrer");
        headers.put("X-Content-Type-Options", "nosniff");
        if (!BLOCK.equals(file)) {
            String type = main ? "text/html" : file.endsWith(".css") ? "text/css"
                    : file.endsWith(".bin") ? "application/octet-stream"
                    : file.endsWith(".png") ? "image/png"
                    : file.endsWith(".webp") ? "image/webp" : "text/javascript";
            try {
                return new WebResourceResponse(type, (type.startsWith("image/") || file.endsWith(".bin")) ? null : "utf-8",
                        200, "OK", headers, assets.open("copilot/" + file));
            } catch (IOException missing) {
                // Missing files are an installation failure. Never fall back to a remote script.
            }
        }
        return new WebResourceResponse("text/plain", "utf-8", 404, "Unavailable", headers, null);
    }
}
