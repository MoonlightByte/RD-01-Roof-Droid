package org.rd01.copilot;

import java.io.File;

public final class CockpitAssetsTest {
    public static void main(String[] args) {
        assert "index.html".equals(CockpitAssets.route(true, true, "GET", "/station"));
        assert "blocked".equals(CockpitAssets.route(false, true, "GET", "/station"));
        assert "blocked".equals(CockpitAssets.route(true, true, "GET", "/api/station"));
        assert "blocked".equals(CockpitAssets.route(true, false, "GET", "/unknown.mjs"));
        assert "blocked".equals(CockpitAssets.route(true, false, "GET", "/../app.mjs"));
        assert "blocked".equals(CockpitAssets.route(false, false, "GET", "/api/info"));
        assert CockpitAssets.route(true, false, "GET", "/api/video") == null;
        assert CockpitAssets.route(true, false, "POST", "/api/station/mode") == null;
        assert CockpitAssets.route(true, false, "POST", "/api/station/companion") == null;
        assert "blocked".equals(CockpitAssets.route(true, false, "GET", "/api/station/companion"));
        File[] inputs = new File(args[0]).listFiles();
        assert inputs != null && inputs.length >= 9;
        for (File file : inputs) {
            String name = file.getName();
            if (!"index.html".equals(name))
                assert name.equals(CockpitAssets.route(true, false, "GET", "/" + name)) : name;
        }
        System.out.println("PASS local assets, document boundaries and API routing");
    }
}
