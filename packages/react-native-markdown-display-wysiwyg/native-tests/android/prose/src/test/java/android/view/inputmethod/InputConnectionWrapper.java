package android.view.inputmethod;

import android.graphics.RectF;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.os.Handler;
import android.view.KeyEvent;
import java.util.concurrent.Executor;
import java.util.function.Consumer;
import java.util.function.IntConsumer;

/**
 * Test-only shim. Layoutlib does not ship android.view.inputmethod.InputConnectionWrapper, so the mockable android.jar
 * stub ("not mocked") would be used; AppCompatEditText wraps its connection in androidx.emoji2's EmojiInputConnection,
 * a subclass of it. This class does what the platform class does: forward every call to the target.
 */
public class InputConnectionWrapper implements InputConnection {
    private InputConnection mTarget;
    private final boolean mMutable;

    public InputConnectionWrapper(InputConnection target, boolean mutable) {
        mMutable = mutable;
        mTarget = target;
    }

    public void setTarget(InputConnection target) {
        if (mTarget != null && !mMutable) throw new SecurityException("not mutable");
        mTarget = target;
    }

    @Override public CharSequence getTextBeforeCursor(int n, int flags) { return mTarget.getTextBeforeCursor(n, flags); }
    @Override public CharSequence getTextAfterCursor(int n, int flags) { return mTarget.getTextAfterCursor(n, flags); }
    @Override public CharSequence getSelectedText(int flags) { return mTarget.getSelectedText(flags); }
    @Override public SurroundingText getSurroundingText(int before, int after, int flags) { return mTarget.getSurroundingText(before, after, flags); }
    @Override public int getCursorCapsMode(int reqModes) { return mTarget.getCursorCapsMode(reqModes); }
    @Override public ExtractedText getExtractedText(ExtractedTextRequest request, int flags) { return mTarget.getExtractedText(request, flags); }
    @Override public boolean deleteSurroundingTextInCodePoints(int before, int after) { return mTarget.deleteSurroundingTextInCodePoints(before, after); }
    @Override public boolean deleteSurroundingText(int before, int after) { return mTarget.deleteSurroundingText(before, after); }
    @Override public boolean setComposingText(CharSequence text, int pos) { return mTarget.setComposingText(text, pos); }
    @Override public boolean setComposingText(CharSequence text, int pos, TextAttribute attribute) { return mTarget.setComposingText(text, pos, attribute); }
    @Override public boolean setComposingRegion(int start, int end) { return mTarget.setComposingRegion(start, end); }
    @Override public boolean setComposingRegion(int start, int end, TextAttribute attribute) { return mTarget.setComposingRegion(start, end, attribute); }
    @Override public boolean finishComposingText() { return mTarget.finishComposingText(); }
    @Override public boolean commitText(CharSequence text, int pos) { return mTarget.commitText(text, pos); }
    @Override public boolean commitText(CharSequence text, int pos, TextAttribute attribute) { return mTarget.commitText(text, pos, attribute); }
    @Override public boolean commitCompletion(CompletionInfo text) { return mTarget.commitCompletion(text); }
    @Override public boolean commitCorrection(CorrectionInfo info) { return mTarget.commitCorrection(info); }
    @Override public boolean setSelection(int start, int end) { return mTarget.setSelection(start, end); }
    @Override public boolean performEditorAction(int action) { return mTarget.performEditorAction(action); }
    @Override public boolean performContextMenuAction(int id) { return mTarget.performContextMenuAction(id); }
    @Override public boolean beginBatchEdit() { return mTarget.beginBatchEdit(); }
    @Override public boolean endBatchEdit() { return mTarget.endBatchEdit(); }
    @Override public boolean sendKeyEvent(KeyEvent event) { return mTarget.sendKeyEvent(event); }
    @Override public boolean clearMetaKeyStates(int states) { return mTarget.clearMetaKeyStates(states); }
    @Override public boolean reportFullscreenMode(boolean enabled) { return mTarget.reportFullscreenMode(enabled); }
    @Override public boolean performSpellCheck() { return mTarget.performSpellCheck(); }
    @Override public boolean performPrivateCommand(String action, Bundle data) { return mTarget.performPrivateCommand(action, data); }
    @Override public void performHandwritingGesture(HandwritingGesture gesture, Executor executor, IntConsumer consumer) { mTarget.performHandwritingGesture(gesture, executor, consumer); }
    @Override public boolean previewHandwritingGesture(PreviewableHandwritingGesture gesture, CancellationSignal signal) { return mTarget.previewHandwritingGesture(gesture, signal); }
    @Override public boolean requestCursorUpdates(int mode) { return mTarget.requestCursorUpdates(mode); }
    @Override public boolean requestCursorUpdates(int mode, int filter) { return mTarget.requestCursorUpdates(mode, filter); }
    @Override public void requestTextBoundsInfo(RectF bounds, Executor executor, Consumer<TextBoundsInfoResult> consumer) { mTarget.requestTextBoundsInfo(bounds, executor, consumer); }
    @Override public Handler getHandler() { return mTarget.getHandler(); }
    @Override public void closeConnection() { mTarget.closeConnection(); }
    @Override public boolean commitContent(InputContentInfo info, int flags, Bundle opts) { return mTarget.commitContent(info, flags, opts); }
    @Override public boolean setImeConsumesInput(boolean consumes) { return mTarget.setImeConsumesInput(consumes); }
    @Override public TextSnapshot takeSnapshot() { return mTarget.takeSnapshot(); }
    @Override public boolean replaceText(int start, int end, CharSequence text, int pos, TextAttribute attribute) { return mTarget.replaceText(start, end, text, pos, attribute); }
}
