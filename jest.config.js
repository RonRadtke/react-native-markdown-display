const shared = {
    preset: 'react-native',
    setupFilesAfterEnv: ['<rootDir>/jest.setup.js'],
};

module.exports = {
    watchman: false,
    projects: [
        {...shared, displayName: 'ios', testPathIgnorePatterns: ['/example/', '/node_modules/', '/__tests__/helpers/']},
        // `*.native.test.tsx` runs on both sides of React Native's own JavaScript.
        {...shared, displayName: 'android', haste: {defaultPlatform: 'android', platforms: ['android', 'ios', 'native']}, testMatch: ['<rootDir>/__tests__/**/*.native.test.tsx']},
    ],
};
