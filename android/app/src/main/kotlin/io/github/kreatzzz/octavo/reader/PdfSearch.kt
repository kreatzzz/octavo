package io.github.kreatzzz.octavo.reader

import com.artifex.mupdf.fitz.Font
import com.artifex.mupdf.fitz.Image
import com.artifex.mupdf.fitz.Matrix
import com.artifex.mupdf.fitz.Point
import com.artifex.mupdf.fitz.Quad
import com.artifex.mupdf.fitz.Rect
import com.artifex.mupdf.fitz.StructuredText
import com.artifex.mupdf.fitz.StructuredTextWalker
import java.text.Normalizer

/**
 * Finds words on a page. MuPDF has a search of its own, but in 1.28.5 it can crash the whole app (it uses a Java reference it has already let go).
 * Case and accents don't matter, and a match may run on into the next line, also across a hyphen.
 */
class PdfSearch(text: StructuredText) : StructuredTextWalker {
    private val letters = StringBuilder()
    private val quads = ArrayList<Quad?>()
    private val lines = ArrayList<Int>()
    private var line = 0

    init { text.walk(this) }

    fun find(query: String): List<List<Quad>> {
        val wanted = fold(query.trim()).replace(Regex("\\s+"), " ")
        if (wanted.isEmpty()) return emptyList()
        return generateSequence(letters.indexOf(wanted)) { letters.indexOf(wanted, it + wanted.length) }.takeWhile { it >= 0 }.map { start ->
            // One box for each line the match touches.
            (start until start + wanted.length).filter { quads[it] != null }.groupBy { lines[it] }.values.map { on ->
                val a = quads[on.first()]!!
                val b = quads[on.last()]!!
                Quad(a.ul_x, a.ul_y, b.ur_x, b.ur_y, a.ll_x, a.ll_y, b.lr_x, b.lr_y)
            }
        }.filter { it.isNotEmpty() }.toList()
    }

    private fun add(letter: Char, quad: Quad?) {
        if (letter == ' ' && letters.endsWith(' ')) return
        letters.append(letter)
        quads += quad
        lines += line
    }

    override fun onChar(code: Int, origin: Point?, font: Font?, size: Float, quad: Quad?, argb: Int, flags: Int, bidi: Int) {
        if (Character.isWhitespace(code) || code == 0xA0) add(' ', quad)
        else if (Character.isValidCodePoint(code)) fold(String(Character.toChars(code))).forEach { add(it, quad) }
    }

    override fun endLine() {
        if (letters.length > 1 && letters.last() in "-\u00AD\u2010" && letters[letters.length - 2].isLetter()) {
            letters.setLength(letters.length - 1)
            quads.removeAt(quads.lastIndex)
            lines.removeAt(lines.lastIndex)
        } else add(' ', null)
        line++
    }

    override fun beginLine(box: Rect?, mode: Int, direction: Point?) = Unit
    override fun beginTextBlock(box: Rect?, flags: Int) = Unit
    override fun endTextBlock() = Unit
    override fun beginStruct(standard: String?, raw: String?, index: Int) = Unit
    override fun endStruct() = Unit
    override fun onImageBlock(box: Rect?, transform: Matrix?, image: Image?) = Unit
    override fun onVector(box: Rect?, info: StructuredTextWalker.VectorInfo?, argb: Int) = Unit

    private fun fold(text: String) = Normalizer.normalize(text, Normalizer.Form.NFKD).filter { Character.getType(it) != Character.NON_SPACING_MARK.toInt() }.lowercase()
}
