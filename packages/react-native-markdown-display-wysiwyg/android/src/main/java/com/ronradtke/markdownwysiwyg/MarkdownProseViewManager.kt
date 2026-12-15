package com.ronradtke.markdownwysiwyg

import com.facebook.react.ReactPackage
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReadableArray
import com.facebook.react.bridge.WritableMap
import com.facebook.react.module.annotations.ReactModule
import com.facebook.react.uimanager.PixelUtil
import com.facebook.react.uimanager.SimpleViewManager
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.UIManagerHelper
import com.facebook.react.uimanager.ViewManager
import com.facebook.react.uimanager.ViewManagerDelegate
import com.facebook.react.uimanager.events.Event
import com.facebook.react.viewmanagers.MarkdownProseViewManagerDelegate
import com.facebook.react.viewmanagers.MarkdownProseViewManagerInterface

/**
 * Fabric view manager of `MarkdownProseView` (codegen spec `src/native/MarkdownProseViewNativeComponent.ts`). The only
 * React Native dependent code of the add-on: it maps props and commands onto [MarkdownProseView] and its listener onto
 * direct events.
 */
@ReactModule(name = MarkdownProseViewManager.NAME)
class MarkdownProseViewManager : SimpleViewManager<MarkdownProseView>(), MarkdownProseViewManagerInterface<MarkdownProseView> {
    private val delegate = MarkdownProseViewManagerDelegate(this)

    override fun getDelegate(): ViewManagerDelegate<MarkdownProseView> = delegate

    override fun getName(): String = NAME

    override fun createViewInstance(context: ThemedReactContext): MarkdownProseView {
        val view = MarkdownProseView(context)
        fun emit(name: String, data: WritableMap) {
            UIManagerHelper.getEventDispatcherForReactTag(context, view.id)?.dispatchEvent(MarkdownProseEvent(UIManagerHelper.getSurfaceId(view), view.id, name, data))
        }
        view.listener = object : MarkdownProseView.Listener {
            override fun onMdChange(text: String, eventCount: Int) = emit("topMdChange", Arguments.createMap().apply {
                putString("text", text)
                putInt("eventCount", eventCount)
            })

            override fun onMdSelection(start: Int, end: Int) = emit("topMdSelection", Arguments.createMap().apply {
                putInt("start", start)
                putInt("end", end)
                putInt("target", view.id)
            })

            override fun onMdContentSize(height: Float) = emit("topMdContentSize", Arguments.createMap().apply { putDouble("height", PixelUtil.toDIPFromPixel(height).toDouble()) })

            override fun onMdFocus() = emit("topMdFocus", Arguments.createMap().apply { putInt("target", view.id) })

            override fun onMdBlur() = emit("topMdBlur", Arguments.createMap().apply { putInt("target", view.id) })

            override fun onMdBoundaryKey(key: String) = emit("topMdBoundaryKey", Arguments.createMap().apply { putString("key", key) })
        }
        return view
    }

    override fun onAfterUpdateTransaction(view: MarkdownProseView) {
        super.onAfterUpdateTransaction(view)
        view.commitProps()
    }

    override fun setPadding(view: MarkdownProseView, left: Int, top: Int, right: Int, bottom: Int) {
        view.setPadding(left, top, right, bottom)
    }

    override fun getExportedCustomDirectEventTypeConstants(): Map<String, Any> {
        val constants = HashMap<String, Any>(super.getExportedCustomDirectEventTypeConstants() ?: emptyMap())
        for (name in EVENTS) constants["top$name"] = mapOf("registrationName" to "on$name")
        return constants
    }

    override fun setText(view: MarkdownProseView, value: String?) = view.setInitialText(value ?: "")

    override fun setSpans(view: MarkdownProseView, value: ReadableArray?) = view.setSpansProp(IntArray(value?.size() ?: 0) { value!!.getInt(it) })

    override fun setSpansHash(view: MarkdownProseView, value: Int) = view.setSpansHashProp(value)

    override fun setTextColor(view: MarkdownProseView, value: Int?) = view.setTextColorProp(value)

    override fun setSyntaxColor(view: MarkdownProseView, value: Int?) = view.setSyntaxColorProp(value)

    override fun setLinkColor(view: MarkdownProseView, value: Int?) = view.setLinkColorProp(value)

    override fun setCodeBackgroundColor(view: MarkdownProseView, value: Int?) = view.setCodeBackgroundColorProp(value)

    override fun setQuoteBarColor(view: MarkdownProseView, value: Int?) = view.setQuoteBarColorProp(value)

    override fun setFontSize(view: MarkdownProseView, value: Float) = view.setFontSizeProp(value)

    override fun setLineHeight(view: MarkdownProseView, value: Float) = view.setLineHeightProp(value)

    override fun setPlaceholder(view: MarkdownProseView, value: String?) = view.setPlaceholderProp(value)

    override fun setPlaceholderTextColor(view: MarkdownProseView, value: Int?) = view.setPlaceholderColorProp(value)

    override fun setEditable(view: MarkdownProseView, value: Boolean) = view.setEditableProp(value)

    override fun setAutoCorrect(view: MarkdownProseView, value: Boolean) = view.setAutoCorrectProp(value)

    override fun setAutoCapitalize(view: MarkdownProseView, value: String?) = view.setAutoCapitalizeProp(value)

    override fun setMaxHeight(view: MarkdownProseView, value: Float) = view.setMaxHeightProp(value)

    override fun setValue(view: MarkdownProseView, text: String, eventCount: Int) = view.setValue(text, eventCount)

    override fun setSelection(view: MarkdownProseView, start: Int, end: Int) = view.setSelectionFromJs(start, end)

    override fun focus(view: MarkdownProseView) = view.focusFromJs()

    override fun blur(view: MarkdownProseView) = view.blurFromJs()

    companion object {
        const val NAME = "MarkdownProseView"
        private val EVENTS = listOf("MdChange", "MdSelection", "MdContentSize", "MdFocus", "MdBlur", "MdBoundaryKey")
    }
}

/** A direct event of [MarkdownProseViewManager]; never coalesced, so no text change, key or focus change is dropped. */
class MarkdownProseEvent(surfaceId: Int, viewId: Int, private val name: String, private val data: WritableMap) : Event<MarkdownProseEvent>(surfaceId, viewId) {
    override fun getEventName(): String = name

    override fun canCoalesce(): Boolean = false

    override fun getEventData(): WritableMap = data
}

/** Registers the view manager; found by autolinking. */
class MarkdownWysiwygPackage : ReactPackage {
    override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> = listOf(MarkdownProseViewManager())
}
