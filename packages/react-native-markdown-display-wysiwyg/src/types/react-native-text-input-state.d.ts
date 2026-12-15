/**
 * React Native's focus registry of text inputs (`Libraries/Components/TextInput/TextInputState.js`), which
 * `Keyboard.dismiss` and `ScrollView` read. React Native ships no type declarations for it.
 */
declare module 'react-native/Libraries/Components/TextInput/TextInputState' {
    import type {HostInstance} from 'react-native';

    interface TextInputStateType {
        blurInput(textField: HostInstance | null): void;
        currentlyFocusedInput(): HostInstance | null;
        focusInput(textField: HostInstance | null): void;
        registerInput(textField: HostInstance): void;
        unregisterInput(textField: HostInstance): void;
    }

    const TextInputState: TextInputStateType;

    export default TextInputState;
}
