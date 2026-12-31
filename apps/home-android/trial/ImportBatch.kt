package garden.crux.home

import java.io.IOException
import java.io.InputStream
import java.io.OutputStream

internal class ImportSizeChanged : IOException()

// Home may commit as soon as the Content-Length arrives. Keep one byte
// back until every stream has ended and closed, even if the last files
// are empty. For an all-empty selection that byte is the header newline.
internal fun writeImportBatch(
    output: OutputStream, header: ByteArray, sizes: List<Long>, open: (Int) -> InputStream
) {
    output.write(header, 0, header.lastIndex)
    var tail = header.last()
    val buffer = ByteArray(65536)
    for (index in sizes.indices) open(index).use { source ->
        var left = sizes[index]
        while (left > 0) {
            val wanted = minOf(buffer.size.toLong(), left).toInt()
            val count = source.read(buffer, 0, wanted)
            if (count !in 1..wanted) throw ImportSizeChanged()
            output.write(tail.toInt())
            output.write(buffer, 0, count - 1)
            tail = buffer[count - 1]
            left -= count
        }
        if (source.read() != -1) throw ImportSizeChanged()
    }
    output.write(tail.toInt())
}
