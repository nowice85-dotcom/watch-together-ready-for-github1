import type { CapacitorConfig } from '@capacitor/cli';

// Set CAPACITOR_SERVER_URL to the public HTTPS URL of your deployed Watch Together server.
// Example: https://watch-together.example.com
const runtimeEnv = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
const serverUrl = runtimeEnv?.CAPACITOR_SERVER_URL || 'https://watch-together-dcm3.onrender.com';

const config: CapacitorConfig = {
  appId: 'com.watchtogether.app',
  appName: 'Watch Together',
  webDir: 'public',
  bundledWebRuntime: false,
  server: {
    url: serverUrl,
    cleartext: false,
    allowNavigation: [
      '*.youtube.com', 'youtube.com', '*.google.com', 'google.com',
      '*.googlevideo.com', '*.archive.org', 'archive.org'
    ]
  },
  android: { allowMixedContent: false },
  ios: { contentInset: 'automatic' }
};

export default config;
