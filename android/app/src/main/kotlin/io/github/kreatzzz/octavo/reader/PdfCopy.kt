package io.github.kreatzzz.octavo.reader

import com.artifex.mupdf.fitz.Buffer
import com.artifex.mupdf.fitz.Document
import com.artifex.mupdf.fitz.PDFDocument
import com.artifex.mupdf.fitz.PDFObject
import java.io.File

/*
 * MuPDF can write an edited document only once. After that a second save leaves out what the first one wrote and is damaged, and
 * undo brings removed marks back. So the open document is never written. Its changes are put onto a fresh copy of the file as it
 * was opened, and only that copy is written. The way to do this comes from Quire (src/engine/rebase.ts), under the same licence.
 */

/** Writes `live`, which was opened from `original`, with its changes into `to`. */
internal fun writeChanged(live: PDFDocument, original: File, password: String, to: File) {
    val copy = changedCopy(live, original, password)
    try {
        // Changes go after the original bytes where that is possible, so those stay exactly as they were, and signed ones stay signed.
        if (live.canBeSavedIncrementally() && copy.canBeSavedIncrementally()) {
            original.copyTo(to, overwrite = true)
            copy.save(to.path, "incremental")
        } else {
            to.delete()
            copy.save(to.path, "encrypt=keep")
        }
    } finally {
        copy.destroy()
    }
}

/** The same without its password, for the printer. */
internal fun writeForPrint(live: PDFDocument, original: File, password: String, to: File) {
    val copy = changedCopy(live, original, password)
    try {
        to.delete()
        copy.save(to.path, "decrypt")
    } finally {
        copy.destroy()
    }
}

private fun changedCopy(live: PDFDocument, original: File, password: String): PDFDocument {
    val copy = Document.openDocument(original.path) as PDFDocument
    try {
        // Asked once only, see PdfReader.load.
        if (copy.needsPassword()) check(copy.authenticatePassword(password)) { "the password no longer fits" }
        if (live.undoRedoPosition() > 0) copyChanges(live, copy)
        return copy
    } catch (error: Throwable) {
        copy.destroy()
        throw error
    }
}

/** Every object that differs is copied. Both come from the same file, so the numbers mean the same things. */
private fun copyChanges(from: PDFDocument, onto: PDFDocument) {
    val before = onto.countObjects()
    val count = from.countObjects()
    while (onto.countObjects() < count) onto.createObject()
    for (number in 1 until count) {
        val source = from.newIndirect(number, 0)
        val target = onto.newIndirect(number, 0)
        val now = source.resolve()
        val was = target.resolve()
        // How the file stores its own index. The copy makes its own.
        if (number >= before && now.isDictionary && now.get("Type").let { it.isName && it.asName() in setOf("XRef", "ObjStm") }) continue
        val stream = source.isStream
        if (now.toString(true, true) == was.toString(true, true) && stream == target.isStream && (!stream || source.readRawStream().contentEquals(target.readRawStream()))) continue
        if (now.isNull) onto.deleteObject(number)
        else {
            target.writeObject(convert(now, onto))
            if (stream) target.writeRawStream(source.readRawStream().let { bytes -> Buffer(bytes.size.coerceAtLeast(1)).apply { writeBytes(bytes) } })
        }
    }
}

/** The same value as an object of `to`. */
private fun convert(value: PDFObject, to: PDFDocument): PDFObject = when {
    value.isIndirect -> to.newIndirect(value.asIndirect(), 0)
    value.isArray -> to.newArray().also { out -> for (item in value) out.push(convert(item, to)) }
    value.isDictionary -> to.newDictionary().also { out -> for (key in value) out.put(key.asName(), convert(value.get(key), to)) }
    value.isBoolean -> to.newBoolean(value.asBoolean())
    value.isInteger -> to.newInteger(value.asInteger())
    value.isReal -> to.newReal(value.asFloat())
    value.isName -> to.newName(value.asName())
    value.isString -> to.newByteString(value.asByteString())
    else -> to.newNull()
}
