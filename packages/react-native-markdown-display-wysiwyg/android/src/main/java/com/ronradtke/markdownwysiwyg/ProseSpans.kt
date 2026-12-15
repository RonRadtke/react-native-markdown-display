package com.ronradtke.markdownwysiwyg

import android.graphics.Canvas
import android.graphics.Paint
import android.text.Layout
import android.text.TextPaint
import android.text.style.BackgroundColorSpan
import android.text.style.ForegroundColorSpan
import android.text.style.LeadingMarginSpan
import android.text.style.LineBackgroundSpan
import android.text.style.LineHeightSpan
import android.text.style.MetricAffectingSpan
import android.text.style.RelativeSizeSpan
import android.text.style.ReplacementSpan
import android.text.style.StrikethroughSpan
import android.text.style.StyleSpan
import android.text.style.TypefaceSpan
import android.text.style.UnderlineSpan
import kotlin.math.ceil
import kotlin.math.floor

/** Marker of every span the view derives from the spans prop; spans without it (composing, suggestion, spell check) are never touched. */
interface MdSpan

/** A paragraph span that is also `UpdateLayout`, so `DynamicLayout` reflows when it is added or removed. */
abstract class MdLayoutSpan : MetricAffectingSpan(), MdSpan {
    override fun updateMeasureState(paint: TextPaint) {}

    override fun updateDrawState(paint: TextPaint) {}
}

/** A marker that stays in the text but takes no space and draws nothing. */
class HiddenSpan : ReplacementSpan(), MdSpan {
    override fun getSize(paint: Paint, text: CharSequence?, start: Int, end: Int, fm: Paint.FontMetricsInt?): Int {
        // MeasuredParagraph may hand over metrics that are only filled by replacement spans.
        if (fm != null) paint.getFontMetricsInt(fm)
        return 0
    }

    override fun draw(canvas: Canvas, text: CharSequence?, start: Int, end: Int, x: Float, top: Int, y: Int, bottom: Int, paint: Paint) {}
}

/** A `-`, `*` or `+` list marker drawn as U+2022; the character itself stays. */
class MdBulletSpan : ReplacementSpan(), MdSpan {
    override fun getSize(paint: Paint, text: CharSequence?, start: Int, end: Int, fm: Paint.FontMetricsInt?): Int {
        if (fm != null) paint.getFontMetricsInt(fm)
        return Math.round(paint.measureText(BULLET))
    }

    override fun draw(canvas: Canvas, text: CharSequence?, start: Int, end: Int, x: Float, top: Int, y: Int, bottom: Int, paint: Paint) {
        canvas.drawText(BULLET, x, y.toFloat(), paint)
    }

    companion object {
        const val BULLET = "•"
    }
}

/** Gives a line whose characters are all hidden zero height (fence lines, setext underlines). */
class CollapsedLineSpan : MdLayoutSpan(), LineHeightSpan {
    override fun chooseHeight(text: CharSequence, start: Int, end: Int, spanstartv: Int, lineHeight: Int, fm: Paint.FontMetricsInt) {
        fm.ascent = 0
        fm.descent = 0
        fm.top = 0
        fm.bottom = 0
    }
}

/**
 * The `lineHeight` style: every line box gets [height] px, its leading split above and below the text, as React
 * Native's `CustomLineHeightSpan` does for a TextInput. A [CollapsedLineSpan] on the same line is applied after it.
 */
class MdLineHeightSpan(private val height: Int) : MdLayoutSpan(), LineHeightSpan {
    override fun chooseHeight(text: CharSequence, start: Int, end: Int, spanstartv: Int, lineHeight: Int, fm: Paint.FontMetricsInt) {
        val leading = height - (fm.descent - fm.ascent)
        fm.ascent -= ceil(leading / 2f).toInt()
        fm.descent += floor(leading / 2f).toInt()
        // The first line's top and the last line's bottom bound the text; inner lines may let tall glyphs overlap.
        if (start == 0) fm.top = fm.ascent
        if (end == text.length) fm.bottom = fm.descent
    }
}

/** Hanging indent of a list item's first line: wrapped lines start below the item text, after the marker. */
class ListIndentSpan(private val rest: Int) : MdLayoutSpan(), LeadingMarginSpan {
    override fun getLeadingMargin(first: Boolean): Int = if (first) 0 else rest

    override fun drawLeadingMargin(c: Canvas, p: Paint, x: Int, dir: Int, top: Int, baseline: Int, bottom: Int, text: CharSequence, start: Int, end: Int, first: Boolean, layout: Layout?) {}
}

/** The bar of one blockquote level in the leading margin of each of its lines. */
class QuoteBarSpan(private val margin: Int, private val barWidth: Int, private val color: Int) : MdLayoutSpan(), LeadingMarginSpan {
    override fun getLeadingMargin(first: Boolean): Int = margin

    override fun drawLeadingMargin(c: Canvas, p: Paint, x: Int, dir: Int, top: Int, baseline: Int, bottom: Int, text: CharSequence, start: Int, end: Int, first: Boolean, layout: Layout?) {
        val style = p.style
        val old = p.color
        p.style = Paint.Style.FILL
        p.color = color
        c.drawRect(x.toFloat(), top.toFloat(), (x + dir * barWidth).toFloat(), bottom.toFloat(), p)
        p.color = old
        p.style = style
    }
}

/** Background box behind each line of a code block. */
class CodeBoxSpan(private val color: Int) : LineBackgroundSpan, MdSpan {
    override fun drawBackground(canvas: Canvas, paint: Paint, left: Int, right: Int, top: Int, baseline: Int, bottom: Int, text: CharSequence, start: Int, end: Int, lineNumber: Int) {
        val old = paint.color
        paint.color = color
        canvas.drawRect(left.toFloat(), top.toFloat(), right.toFloat(), bottom.toFloat(), paint)
        paint.color = old
    }
}

/** Horizontal rule across the line of a hidden thematic break. */
class RuleSpan(private val thickness: Int, private val color: Int) : LineBackgroundSpan, MdSpan {
    override fun drawBackground(canvas: Canvas, paint: Paint, left: Int, right: Int, top: Int, baseline: Int, bottom: Int, text: CharSequence, start: Int, end: Int, lineNumber: Int) {
        val old = paint.color
        val middle = (top + bottom) / 2f
        paint.color = color
        canvas.drawRect(left.toFloat(), middle - thickness / 2f, right.toFloat(), middle + thickness / 2f, paint)
        paint.color = old
    }
}

class MdStyleSpan(style: Int) : StyleSpan(style), MdSpan

class MdUnderlineSpan : UnderlineSpan(), MdSpan

class MdStrikethroughSpan : StrikethroughSpan(), MdSpan

class MdMonospaceSpan : TypefaceSpan("monospace"), MdSpan

class MdColorSpan(color: Int) : ForegroundColorSpan(color), MdSpan

class MdBackgroundSpan(color: Int) : BackgroundColorSpan(color), MdSpan

class MdSizeSpan(proportion: Float) : RelativeSizeSpan(proportion), MdSpan
