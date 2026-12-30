@main
struct PlaybackPositionsCheck {
  static func main() {
    let session = PlaybackPositions()
    func open(_ id: String, _ revision: String) -> Int {
      Int(session.open(id, revision))
    }
    func close(_ id: String, _ revision: String, _ seconds: Double) {
      session.close(id, revision, seconds: seconds, duration: 60)
    }

    precondition(open("song", "one") == 0)
    close("song", "one", 12)
    precondition(open("film", "one") == 0)
    close("film", "one", 15)
    let resumed = open("song", "one")
    precondition(PlaybackPositions().open("song", "one") == 0)
    let changed = open("song", "two")
    close("song", "one", 30) // late close from an obsolete reader
    precondition(open("song", "two") == 0)
    close("song", "two", 12)
    close("song", "two", 60)
    let finished = open("song", "two")
    close("song", "two", 12)
    session.clear()
    close("song", "two", 24)
    let revoked = open("song", "two")

    for index in 0...32 {
      _ = open(String(index), "two")
      close(String(index), "two", 10)
    }
    precondition(open("0", "two") == 0 && open("1", "two") == 10)
    close("1", "two", 0)
    precondition(open("1", "two") == 0)
    close("1", "two", .infinity)
    precondition(open("1", "two") == 0)
    let observed = [resumed, changed, finished, revoked]
    precondition(observed == [12, 0, 0, 0])
    print("PLAYBACK_POSITIONS [" + observed.map(String.init).joined(separator: ",") + "]")
  }
}
