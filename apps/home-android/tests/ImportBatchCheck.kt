package garden.crux.home

import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.IOException

// Compile with trial/ImportBatch.kt. No device, storage or pairing needed.
fun main() {
    val header = "{}\n".encodeToByteArray()
    val empty = byteArrayOf()
    val large = ByteArray(131073) { it.toByte() }
    val one = byteArrayOf(-1)

    val complete = mutableListOf<Boolean>()
    fun exercise(
        name: String, sizes: List<Long>, vararg inputs: ByteArray,
        failClose: Boolean = false, badRead: Int? = null
    ) {
        val wire = ByteArrayOutputStream()
        val result = runCatching {
            wire.buffered(65536).use { output ->
                writeImportBatch(output, header, sizes) { index ->
                    object : ByteArrayInputStream(inputs[index]) {
                        override fun read(bytes: ByteArray, offset: Int, length: Int): Int =
                            badRead ?: super.read(bytes, offset, length)
                        override fun close() {
                            if (failClose && index == inputs.lastIndex) throw IOException("Provider failed")
                        }
                    }
                }
            }
        }
        complete.add(wire.size().toLong() == header.size + sizes.sum())
        if (failClose || badRead != null || sizes != inputs.map { it.size.toLong() }) {
            val problem = result.exceptionOrNull()
            check(if (failClose) problem?.message == "Provider failed" else problem is ImportSizeChanged) {
                "Unexpected import outcome: $name ($problem)"
            }
            // Closing a buffered stream flushes it even on exceptions. Home
            // must never receive a complete Content-Length in that case.
            check(wire.size() < header.size + sizes.sum()) { "Complete request after failure: $name" }
        } else {
            result.getOrThrow()
            check(wire.toByteArray().contentEquals(inputs.fold(header) { bytes, input -> bytes + input })) { name }
        }
    }

    exercise("empty batch contents", listOf(0, 0), empty, empty)
    exercise("multiple buffers", listOf(0, 131073, 1, 0), empty, large, one, empty)
    exercise("grew", listOf(131072), large)
    exercise("shrank", listOf(2), one)
    exercise("grew from empty", listOf(0), one)
    exercise("trailing empty changed", listOf(131073, 0), large, one)
    // Report the six selections shared with iPhone. The checks below
    // also exercise Android-specific failures from content providers.
    println("IMPORT_BATCH $complete")
    exercise("zero-length read", listOf(1), one, badRead = 0)
    exercise("impossible read length", listOf(1), one, badRead = 2)
    exercise("failed after reading", listOf(1), one, failClose = true)
    exercise("trailing empty failed to close", listOf(131073, 0), large, empty, failClose = true)
}
