import react from '@vitejs/plugin-react';
import { federation } from '@module-federation/vite';
import { moduleFederationShared } from '@iobroker/types-vis-2/modulefederation.vis.config';
import pack from './package.json' with { type: 'json' };

// VIS-2 widgets of SourceAnalytix, built like the vis-2-widgets-material set. The shared modules come
// from @iobroker/types-vis-2, so they match what vis-2 provides.
const config = {
    plugins: [
        federation({
            manifest: true,
            name: 'vis2SourceAnalytixWidgets',
            filename: 'customWidgets.js',
            exposes: {
                './Source': './src/Source.tsx',
                './Value': './src/Value.tsx',
                './Advance': './src/Advance.tsx',
                './Compare': './src/Compare.tsx',
                './Media': './src/Media.tsx',
                './Billing': './src/Billing.tsx',
                './Consumers': './src/Consumers.tsx',
                './translations': './src/translations.ts',
            },
            remotes: {},
            shared: moduleFederationShared(pack),
            dts: false,
        }),
        react(),
    ],
    base: './',
    resolve: {
        tsconfigPaths: true,
        dedupe: ['react', 'react-dom', '@emotion/react', '@mui/material', '@mui/system', '@mui/icons-material'],
    },
    build: {
        target: 'chrome89',
        outDir: './build',
        rollupOptions: {
            onwarn(warning: { code: string }, warn: (warning: { code: string }) => void): void {
                // Suppress "Module level directives cause errors when bundled" warnings
                if (warning.code === 'MODULE_LEVEL_DIRECTIVE') {
                    return;
                }
                warn(warning);
            },
        },
    },
};

export default config;
