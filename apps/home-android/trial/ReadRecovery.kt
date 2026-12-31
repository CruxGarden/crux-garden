package garden.crux.home

import java.io.EOFException
import java.io.IOException
import java.net.SocketException
import java.net.SocketTimeoutException

// Don't replay a rejected request, a failed identity check or a malformed reply.
internal fun Throwable.isReadInterruption() =
    this is SocketTimeoutException || this is SocketException || this is EOFException

// Only the directory GET is repeatable. A write followed by a lost directory
// read must never replay the edit, including Undo or Redo.
internal fun <T> readDirectoryPage(path: String, get: (String) -> T): T {
    require(path.startsWith("/api/shelf?") || path.startsWith("/api/atlas?"))
    return try {
        get(path)
    } catch (failure: IOException) {
        if (!failure.isReadInterruption()) throw failure
        get(path)
    }
}
