const shared = {
    preset: 'react-native',
    setupFilesAfterEnv: ['<rootDir>/jest.setup.js'],
    watchman: false,
};

module.exports = {
    projects: [
        {...shared, displayName: 'ios', testPathIgnorePatterns: ['/example/', '/node_modules/', '\\.android\\.test\\.tsx?$']},
        // The Android side of React Native's own JavaScript, for `*.android.test.tsx`.
        {...shared, displayName: 'android', haste: {defaultPlatform: 'android', platforms: ['android', 'ios', 'native']}, testMatch: ['<rootDir>/__tests__/**/*.android.test.tsx']},
    ],
};
