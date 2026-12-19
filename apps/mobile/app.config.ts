import { ExpoConfig } from 'expo/config';

// Only the dedicated local release receives this public, reviewed pair.
function previewConfig() {
    if (process.env.APP_ENV !== 'atlas-preview' && process.env.EXPO_PUBLIC_BOGA_ATLAS !== 'preview'
        && process.env.EAS_BUILD_PROFILE !== 'preview-atlas' && process.env.EAS_BUILD_PROFILE !== 'preview-metro'
        && !process.env.BOGA_METRO_HYBRID) return undefined;
    return require('./atlas-preview.cjs')(process.env);
}

const APP_SCHEME = "boga3";

const DEFAULT_BOGA_AGENT_CONNECT_URL =
    "https://sparkling-violet-dc56.sboschianpest.workers.dev/connect";

function resolveAndroidPackage(): string {
    if (process.env.ANDROID_PACKAGE) {
        return process.env.ANDROID_PACKAGE;
    }
    // Fail closed: production builds must never silently inherit the dev package ID.
    if (
        process.env.IOS_BUNDLE_ID === "com.phano.boga3" ||
        (process.env.APP_ENV === "prod" && process.env.IOS_BUNDLE_ID !== "com.phano.boga3.dev")
    ) {
        throw new Error(
            "ANDROID_PACKAGE must be explicitly defined for production builds (expected com.phano.boga3)."
        );
    }
    return "com.phano.boga3.dev";
}

// The design-language typefaces (docs/specs/ui/design-language.md §3),
// embedded in the binary by the expo-font config plugin so the OS registers
// them before JS runs: no runtime load, no splash gate, no flash of the system
// font. `family` is each file's typographic family name (name ID 16) — iOS
// groups embedded faces under it and picks a face by `fontWeight`, and the
// Android XML family below is registered under the same string, so
// `{ fontFamily, fontWeight }` resolves identically on both. `uiFonts` in
// components/ui/tokens.ts is the app-side vocabulary for these faces;
// __tests__/ui-fonts-embedded.test.ts holds the three in step.
const EMBEDDED_FONT_FACES = [
    { family: "Archivo", weight: 600, file: "archivo/600SemiBold/Archivo_600SemiBold.ttf" },
    { family: "Archivo", weight: 700, file: "archivo/700Bold/Archivo_700Bold.ttf" },
    { family: "Archivo", weight: 800, file: "archivo/800ExtraBold/Archivo_800ExtraBold.ttf" },
    { family: "Source Sans 3", weight: 400, file: "source-sans-3/400Regular/SourceSans3_400Regular.ttf" },
    { family: "Source Sans 3", weight: 600, file: "source-sans-3/600SemiBold/SourceSans3_600SemiBold.ttf" },
    { family: "IBM Plex Mono", weight: 500, file: "ibm-plex-mono/500Medium/IBMPlexMono_500Medium.ttf" },
    { family: "IBM Plex Mono", weight: 600, file: "ibm-plex-mono/600SemiBold/IBMPlexMono_600SemiBold.ttf" },
    { family: "IBM Plex Mono", weight: 700, file: "ibm-plex-mono/700Bold/IBMPlexMono_700Bold.ttf" },
] as const;

function embeddedFontPath(file: string): string {
    return `./node_modules/@expo-google-fonts/${file}`;
}

// iOS takes a flat file list (Info.plist `UIAppFonts`). Android takes one XML
// font family per `fontFamily`, which is what lets `fontWeight` pick the face
// there too — a flat file list would register each file under its file name.
function embeddedFontsPluginProps() {
    const families = [...new Set(EMBEDDED_FONT_FACES.map((face) => face.family))];
    return {
        ios: {
            fonts: EMBEDDED_FONT_FACES.map((face) => embeddedFontPath(face.file)),
        },
        android: {
            fonts: families.map((family) => ({
                fontFamily: family,
                fontDefinitions: EMBEDDED_FONT_FACES.filter((face) => face.family === family).map(
                    (face) => ({ path: embeddedFontPath(face.file), weight: face.weight })
                ),
            })),
        },
    };
}

const baseConfig = ({ config }: { config: ExpoConfig }) => ({
    ...config,

    name: process.env.APP_NAME ?? "Boga3",
    slug: "boga3",
    version: "2.2.0",
    // The root stack keeps screens in portrait and lets the expanded Timeline rotate.
    orientation: "default",
    icon: "./assets/images/app-icons/warm.png",
    scheme: APP_SCHEME,
    // "automatic", so the app can read and follow the phone's mode: a pinned
    // "light" makes the OS report light whatever the phone is set to. The
    // app then pins its own native UI — alerts, the keyboard, pickers — to
    // the mode the user chose, or unpins it for System
    // (components/ui/theme-native.ts), so this value never decides how a
    // screen looks.
    userInterfaceStyle: "automatic",

    ios: {
        supportsTablet: true,
        infoPlist: {
            ITSAppUsesNonExemptEncryption: false,
            // Development builds only (expo-dev-menu reads it as its default): no
            // floating "Dev tools" button, which SDK 57's dev menu adds over the
            // top-right of every screen, where it takes taps meant for header
            // actions like Finish. The menu still opens by shake or ^D.
            EXDevMenuShowFloatingActionButton: false
        },
        bundleIdentifier: process.env.IOS_BUNDLE_ID ?? "com.anonymous.boga3",
        buildNumber: process.env.IOS_BUILD_NUMBER ?? "1"
    },

    android: {
        package: resolveAndroidPackage(),
        predictiveBackGestureEnabled: false,
        // Alternate launcher aliases inherit explicit filters, not Expo's scheme filter.
        intentFilters: [{
            action: "VIEW",
            category: ["BROWSABLE", "DEFAULT"],
            data: { scheme: APP_SCHEME },
        }]
    },

    web: {
        output: "static",
        favicon: "./assets/images/favicon.png"
    },

    plugins: [
        "expo-dev-client",
        [
            "expo-alternate-app-icons",
            [
                ...["Slate", "Forest", "Plum", "Rainbow"].map((name) => ({ name, file: name.toLowerCase() })),
                ...["Warm", "Slate", "Forest", "Plum", "Rainbow"].map((name) => ({
                    name: `${name}November`, file: `${name.toLowerCase()}-november`,
                })),
            ].map(({ name, file }) => ({
                name,
                ios: `./assets/images/app-icons/${file}.png`,
                android: { foregroundImage: `./assets/images/app-icons/${file}.png` },
            })),
        ],
        "./plugins/with-android-app-icon-state",
        "expo-router",
        ["expo-screen-orientation", { initialOrientation: "PORTRAIT" }],
        [
            "expo-splash-screen",
            {
                image: "./assets/images/splash-icon.png",
                imageWidth: 200,
                resizeMode: "contain",
                // White in both modes, with no `dark` variant. The splash is
                // drawn before JS reads the chosen mode, so a dark variant
                // would follow the phone rather than the choice; and a dark
                // splash makes expo-splash-screen write its own
                // UIUserInterfaceStyle into Info.plist (prebuild warns
                // "preventing splash screen from working properly").
                backgroundColor: "#ffffff"
            }
        ],
        "expo-secure-store",
        ["expo-audio", { microphonePermission: false, recordAudioAndroid: false, enableBackgroundPlayback: false, enableBackgroundRecording: false }],
        ["expo-notifications", { enableRemoteNotifications: true }],
        ["./plugins/with-boga-notifications", { fonts: EMBEDDED_FONT_FACES.map((face) => embeddedFontPath(face.file)) }],
        [
            "expo-location",
            {
                locationWhenInUsePermission:
                    "Allow Boga3 to use your location while the app is open to suggest your current gym.",
                isIosBackgroundLocationEnabled: false,
                isAndroidBackgroundLocationEnabled: false,
                isAndroidForegroundServiceEnabled: false
            }
        ],
        ["expo-sensors", { motionPermission: false }],
        "expo-background-task",
        // Apple Health: read workouts and optional bodyweight on foreground. No write
        // access and no background delivery (the plugin's default adds it).
        [
            "@kingstinct/react-native-healthkit",
            {
                NSHealthShareUsageDescription:
                    "Allow Boga3 to read your workouts for coaching and new weight readings for your bodyweight history.",
                // App Store validation requires this for the SDK's write APIs, even with read-only authorization.
                NSHealthUpdateUsageDescription:
                    "Boga3 reads workouts and weight readings and does not write or update Apple Health data.",
                background: false
            }
        ],
        ["expo-font", embeddedFontsPluginProps()],
        // Android-only: bakes expo-dev-menu's "no launch menu / no FAB" meta-data
        // into the manifest so the dev menu never covers the RN root in the
        // android-* Maestro lanes (iOS seeds the same prefs at runtime).
        "./plugins/with-android-dev-menu-preferences"
    ],

    experiments: {
        typedRoutes: true,
        reactCompiler: true
    },

    owner: "brotherhood-of-ghisa",

    extra: {
        env: process.env.APP_ENV,
        releaseCodename: "Chav Jean Pensant",
        bogaAgentConnectUrl:
            process.env.EXPO_PUBLIC_BOGA_AGENT_CONNECT_URL?.trim() ||
            DEFAULT_BOGA_AGENT_CONNECT_URL,
        eas: {
            projectId: "3c00cd23-0946-4eb6-bbf0-4542879cd314"
        },
    }


});

export default (input: { config: ExpoConfig }) => {
    const config = baseConfig(input);
    // The Metro process never receives the embedded pair or the Mac key.
    if (process.env.BOGA_METRO_SERVER === '1' && !process.env.EAS_BUILD_PROFILE && !process.env.BOGA_METRO_HYBRID) return config;
    const preview = previewConfig();
    if (!preview) return config;
    // Expo auto-applies the installed dev plugin, so disable its generated
    // scheme explicitly. No push extensions, shared Keychain group or Cloud
    // consent URL. Keep the ordinary Preview and production profiles untouched.
    const metro = process.env.BOGA_METRO_HYBRID === '1'
        ? require('./preview-metro.cjs').nativeConfig(process.env) : undefined;
    const omitted = new Set(['expo-dev-client', './plugins/with-boga-notifications', 'expo-notifications']);
    return {
        ...config,
        scheme: 'boga3-preview',
        updates: { enabled: false },
        plugins: [
            ...(metro ? ['./plugins/with-preview-metro'] : []),
            ['expo-dev-client', { addGeneratedScheme: false }],
            ['expo-notifications', { enableRemoteNotifications: false }],
            ...config.plugins.filter(entry => !omitted.has(String(Array.isArray(entry) ? entry[0] : entry))),
        ],
        extra: { ...config.extra, bogaAgentConnectUrl: undefined, preview, metro },
    };
};
