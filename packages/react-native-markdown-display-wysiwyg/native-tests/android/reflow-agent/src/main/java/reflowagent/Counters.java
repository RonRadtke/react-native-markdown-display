package reflowagent;

/** Counters incremented by code the agent injects into android.text.DynamicLayout and its ChangeWatcher. Boot class path. */
public final class Counters {
    public static long reflows;
    public static long reflowAfterChars;
    public static long reflowNanos;
    public static long textChanged;
    public static long spanChanged;
    public static long spanChangedLayout;
    public static long spanAdded;
    public static long spanAddedLayout;
    public static long spanRemoved;
    public static long spanRemovedLayout;
    public static long laidOutChars;
    private static long started;

    private static final ClassValue<Boolean> UPDATE_LAYOUT = new ClassValue<Boolean>() {
        @Override
        protected Boolean computeValue(Class<?> type) {
            for (Class<?> c = type; c != null; c = c.getSuperclass()) {
                if (implementsUpdateLayout(c)) return true;
            }
            return false;
        }
    };

    private static boolean implementsUpdateLayout(Class<?> c) {
        if (c.getName().equals("android.text.style.UpdateLayout")) return true;
        for (Class<?> i : c.getInterfaces()) if (implementsUpdateLayout(i)) return true;
        return false;
    }

    private static boolean layout(Object what) {
        return what != null && UPDATE_LAYOUT.get(what.getClass());
    }

    public static void reflowEnter(int where, int before, int after) {
        reflows++;
        reflowAfterChars += after;
        started = System.nanoTime();
    }

    public static void reflowExit() {
        reflowNanos += System.nanoTime() - started;
    }

    /** A StaticLayout builder set to lay out [start, end), which DynamicLayout.reflow does after widening its region. */
    public static void laidOut(int start, int end) {
        laidOutChars += end - start;
    }

    public static void textChanged() { textChanged++; }

    public static void spanChanged(Object what) {
        spanChanged++;
        if (layout(what)) spanChangedLayout++;
    }

    public static void spanAdded(Object what) {
        spanAdded++;
        if (layout(what)) spanAddedLayout++;
    }

    public static void spanRemoved(Object what) {
        spanRemoved++;
        if (layout(what)) spanRemovedLayout++;
    }

    public static void reset() {
        reflows = reflowAfterChars = reflowNanos = textChanged = spanChanged = spanChangedLayout = spanAdded = spanAddedLayout = spanRemoved = spanRemovedLayout = laidOutChars = 0;
    }

    /** reflows, reflowAfterChars, reflowNanos, textChanged, spanChanged, spanChangedLayout, spanAdded, spanAddedLayout, spanRemoved, spanRemovedLayout, laidOutChars */
    public static long[] snapshot() {
        return new long[] {reflows, reflowAfterChars, reflowNanos, textChanged, spanChanged, spanChangedLayout, spanAdded, spanAddedLayout, spanRemoved, spanRemovedLayout, laidOutChars};
    }
}
