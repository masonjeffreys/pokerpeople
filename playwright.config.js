// End-to-end tests: start the real server and drive it with headless Chromium.
// Run with `npm run test:e2e`.
const { defineConfig, devices } = require('@playwright/test');

const PORT = process.env.E2E_PORT || 8181;

module.exports = defineConfig({
    testDir: './test/e2e',
    // Games live in the server's memory, so run one test at a time against one server.
    workers: 1,
    fullyParallel: false,
    timeout: 30000,
    expect: { timeout: 5000 },
    reporter: 'list',
    use: {
        baseURL: 'http://localhost:' + PORT,
        trace: 'retain-on-failure'
    },
    projects: [
        { name: 'chromium', use: { ...devices['Desktop Chrome'] } }
    ],
    webServer: {
        command: 'node index.js',
        url: 'http://localhost:' + PORT,
        env: { PORT: String(PORT) },
        reuseExistingServer: false,
        stdout: 'ignore',
        stderr: 'pipe'
    }
});
