import { defineConfig } from "vite";

export default defineConfig({
    server: {
        allowedHosts: [
            "lexington.tail4f1149.ts.net",
            ".tail4f1149.ts.net",
            "localhost",
            "127.0.0.1",
        ],
    },
});
