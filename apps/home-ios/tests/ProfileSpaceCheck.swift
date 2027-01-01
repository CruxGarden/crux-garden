import Foundation

@main
enum ProfileSpaceCheck {
  static func checkPanelLocations() {
    let parent = UUID().uuidString.lowercased()
    let id = UUID().uuidString.lowercased()
    let address = "/garden/" + parent + "/crux/" + id
    for wrong in [id, "https://home" + address, address + "/more", address + "?token=private",
                  address.uppercased(), address.replacingOccurrences(of: "/crux/", with: "/gate/"),
                  address.replacingOccurrences(of: id, with: parent),
                  address.replacingOccurrences(of: id, with: String(repeating: "z", count: 36))] {
      precondition(PanelLocation(.shared, wrong) == nil)
    }
    var titles: [String] = []
    for area: PanelLocation.Area in [.calendar, .lights, .shared, .offline] {
      var panel = PanelRoute(area)
      let stale = panel.begin()
      let first = panel.begin()
      panel.finish(first, path: area.rawValue, address: address)
      let place = panel.current!
      precondition(place.id == id && place.area == area)
      panel.open(place)
      precondition(panel.selected == place)
      titles.append(panel.selected!.area.title)
      let scope = panel.selected!.id
      precondition(Conversation.list(scope) as? [String: String] == ["op": "list", "scope": id])
      precondition(ChatChoice.scopedAgent("list", id: scope) == ["op": "list", "scope": id])
      let poll = panel.begin()
      panel.finish(poll, path: area.rawValue, address: address)
      precondition(panel.selected == place)
      let revoked = panel.begin()
      panel.finish(revoked, path: area.rawValue, address: nil)
      panel.finish(stale, path: area.rawValue, address: address)
      panel.open(place)
      precondition(panel.current == nil && panel.selected == nil)
      let cancelled = panel.begin()
      panel.clear()
      panel.finish(cancelled, path: area.rawValue, address: address)
      precondition(panel.current == nil)
      for path in ["/api/people", "/api/gyro", "/api/atlas", area.rawValue + "?stale"] {
        let unrelated = panel.begin()
        panel.finish(unrelated, path: path, address: address)
        precondition(panel.current == nil)
      }
    }
    let data = try! JSONEncoder().encode(titles)
    print("PANEL_SCOPES " + String(decoding: data, as: UTF8.self))
  }

  static func checkGuide() {
    for unknown in ["", "broken", "later-unknown"] {
      precondition(PhoneGuide.current(unknown, create: true) == nil && PhoneGuide.resume(unknown) == .access)
      precondition(PhoneGuide.menu(unknown) == "Start guide")
    }
    for step in PhoneGuide.allCases {
      precondition(PhoneGuide.current(step.rawValue, create: true) == step)
      precondition(PhoneGuide.current(step.paused, create: true) == nil && PhoneGuide.resume(step.paused) == step)
      precondition(PhoneGuide.menu(step.paused) == "Resume guide")
      if step.optional { precondition(step.advance(create: true, skip: true).1 == .stay) }
    }
    let access = PhoneGuide.access, note = PhoneGuide.note, atlas = PhoneGuide.atlas, audience = PhoneGuide.audience
    precondition(!access.optional && access.back(create: true) == nil && !audience.optional)
    precondition(access.advance(create: true) == (note.rawValue, .stay))
    precondition(note.back(create: true) == .access && note.advance(create: true) == (atlas.rawValue, .write))
    precondition(PhoneGuide.current(PhoneGuide.resume(note.paused).rawValue, create: false) == .atlas)
    precondition(access.advance(create: false).0 == atlas.rawValue && note.advance(create: false).1 == .stay)
    precondition(atlas.back(create: false) == .access && atlas.back(create: true) == .note)
    precondition(atlas.advance(create: false) == (audience.rawValue, .map))
    precondition(audience.back(create: false) == .atlas)
    let (done, action) = audience.advance(create: false)
    precondition(action == .home && PhoneGuide.current(done, create: true) == nil)
    precondition(PhoneGuide.menu(done) == "Replay guide" && PhoneGuide.resume(done) == .access)
  }

  static func main() throws {
    checkGuide()
    checkPanelLocations()
    func decode(_ value: String) throws -> ProfileReply {
      try JSONDecoder().decode(ProfileReply.self, from: Data(value.utf8))
    }
    func settings(_ role: String, external: Bool = true) throws -> PhoneProfile {
      try decode("""
        {"profile":{"id":"a","homeName":"Nest","role":"\(role)","mood":{"light":"dawn"},
          "shared":true,"homeChat":false,"ai":false,"external":\(external)}}
        """).profile!
    }
    let member = try settings("member")
    precondition(member.homeName == "Nest" && member.mood.light == "dawn" && member.mood.weather == nil)
    precondition(member.visits && member.shared && !member.homeChat && !member.ai)
    let restricted = try [settings("child"), settings("unknown"), settings("admin", external: false)]
    precondition(restricted.allSatisfy { !$0.visits })
    let renamed = PhoneProfile.name("  Nest  ") as? [String: String]
    precondition(renamed == ["op": "preferences", "homeName": "Nest"])
    precondition(PhoneProfile.name(" ") == nil && PhoneProfile.name(String(repeating: "a", count: 41)) == nil)
    precondition(PhoneProfile.name("a\u{202E}b") == nil)
    let light = PhoneProfile.appearance(light: "day")
    precondition(light.count == 2 && light["op"] as? String == "preferences")
    precondition(light["mood"] as? [String: String] == ["light": "day"])
    precondition(PhoneProfile.appearance(weather: "rain")["mood"] as? [String: String] == ["weather": "rain"])
    let directory = try decode("""
      {"me":{"id":"a","name":"Ash"},"people":[{"id":"a","name":"Ash"},
        {"id":"b","name":"Bay"},{"id":"c","name":"Cy"}],
        "threads":[{"to":["b","c"],"name":"Bay, Cy","text":"Hello","unread":2,"at":42}]}
      """)
    precondition(ChatChoice.nearby.party == .person && ChatChoice.nearby.location == .local)
    precondition(ChatChoice.connected.location == .remote && ChatChoice.connected.party == .person)
    precondition(ChatChoice.agent(cloud: true).location == .remote)
    precondition(ChatChoice.agent(cloud: false).location == .local)
    precondition(ChatChoice.agent(cloud: nil).location == nil)
    for ids: Set<String> in [[], ["a"], ["a", "b"], ["home"], ["unknown"]] {
      precondition(LocalAudience.selected(ids, in: directory) == nil)
    }
    let team = LocalAudience.selected(["c", "b"], in: directory)!
    let direct = LocalAudience.selected(["b"], in: directory)!
    let home = LocalAudience.person("home")
    precondition(team == directory.threads?.first?.to && directory.threads?.first?.unread == 2)
    let drafts = [team: "Group", direct: "Private", home: "All"]
    precondition(drafts[directory.threads!.first!.to] == "Group" && drafts[direct] == "Private")
    precondition(direct.request()?["to"] as? String == "b" && home.request()?["to"] as? String == "home")
    precondition(team.request()?["to"] as? [String] == ["b", "c"])
    let recent = ProfilePoll(me: "a", target: nil, generation: 2)
    precondition(recent.packet?.count == 1 && recent.packet?["op"] as? String == "list")
    precondition(recent.action(directory) == .update)
    precondition(ProfilePoll(me: "b", target: nil, generation: 2).action(directory) == .clear)
    let groupChat = Conversation(to: team, route: .global)
    let opened = ProfilePoll(me: "a", target: groupChat, generation: 3)
    precondition(opened.packet?["op"] as? String == "read" && Set(opened.packet!.keys) == ["op", "to"])
    let response = try decode(#"{"to":["b","c"],"messages":[]}"#)
    precondition(opened.action(response) == .update && opened.action(directory) == .clear)
    precondition(ProfilePoll(me: "a", target: Conversation(to: direct, route: .global), generation: 3).action(response) == .clear)
    precondition(opened != ProfilePoll(me: "a", target: groupChat, generation: 4))
    let threads = try decode("""
      {"threads":[{"to":"b","name":"Bay","text":"1","unread":0},
        {"to":"b","room":"first","scopeTitle":"Plans","name":"Bay","text":"2","unread":1},
        {"to":"b","room":"second","subject":"Tea","name":"Bay","text":"3","unread":0}]}
      """).threads!
    let global = Conversation(to: direct, route: .global)
    let first = threads[1].chat
    let second = threads[2].chat
    precondition(global == threads[0].chat && Set([global, first, second]).count == 3)
    precondition(threads[1].label == "Bay · Plans" && threads[2].label == "Bay" && threads[2].subject == "Tea")
    let scoped = ProfilePoll(me: "a", target: nil, generation: 1, scope: "stable")
    precondition(scoped.packet as? [String: String] == ["op": "list", "scope": "stable"])
    let next = ProfilePoll(me: "a", target: nil, generation: 1, scope: "stable", page: 1)
    precondition(next != scoped && next.packet?["scope"] as? String == "stable" && next.packet?["page"] as? Int == 1)
    precondition(Conversation.list(nil, page: 2)["page"] as? Int == 2 && Conversation.list(nil)["page"] == nil)
    let older = try decode(#"{"more":true,"threads":[]}"#)
    precondition(older.more == true && directory.more == nil)
    for to in [home, direct, team] {
      let draft = Conversation.start(to, scope: "stable")
      precondition(draft.isDraft && draft.request() == nil)
      let probe = ProfilePoll(me: "a", target: draft, generation: 1, scope: "stable")
      precondition(probe.packet as? [String: String] == ["op": "list", "scope": "stable"])
      precondition(probe.action(directory) == .keep && probe.action(nil) == .clear)
      precondition(probe.action(response) == .clear)
      let send = draft.request("Hi")!
      precondition(send["scope"] as? String == "stable" && send["start"] as? Bool == true)
      precondition(Set(send.keys) == ["op", "to", "scope", "start", "text", "requestId"])
      let retry = draft.request("Hi")!
      precondition(send["requestId"] as? String == retry["requestId"] as? String)
      let second = Conversation.start(to, scope: "stable")
      precondition(draft != second && send["requestId"] as? String != second.request("Hi")?["requestId"] as? String)
    }
    let new = Conversation.start(direct, scope: nil)
    precondition(new != global && new.request("Hi")?["scope"] == nil)
    let empty = try decode(#"{"to":"b","messages":[]}"#)
    let assigned = try decode(#"{"to":"b","room":"first","messages":[]}"#)
    precondition(new.resolved(empty) == nil && new.resolved(empty, sent: true) == nil)
    precondition(new.resolved(assigned, sent: true) == first && first.resolved(assigned) == first)
    precondition(first.resolved(empty) == nil && second.resolved(assigned) == nil && global.resolved(assigned) == nil)
    let poll = ProfilePoll(me: "a", target: first, generation: 5, scope: "stable", page: 1)
    precondition(poll.packet as? [String: String] == ["op": "read", "to": "b", "room": "first"])
    precondition(Set(first.request("Hi")!.keys) == ["op", "to", "room", "text", "requestId"])
    for op in ["list", "topic", "send"] {
      precondition(ChatChoice.scopedAgent(op, id: "stable") == ["op": op, "scope": "stable"])
    }
    for op in ["plan", "saveReply", "choose", "confirm", "visit"] {
      precondition(ChatChoice.scopedAgent(op, id: "stable") == nil)
    }
    let mixed = try decode("""
      {"messages":[{"id":"1","from":"a","name":"Ash","text":"One"},
        {"id":"2","from":"b","name":"Bay","text":"Private"},
        {"id":"3","from":"agent","name":"Amber","text":"Three","agent":true}],
        "agents":[{"id":"1","name":"Amber","remote":false},{"id":"2","name":"Blue","remote":true}]}
      """)
    let lines = mixed.messages!, agents = mixed.agents!
    let choice = AgentSelection(lines: lines.filter { $0.id != "2" }, agents: agents)
    precondition(lines.last?.label == "Agent · Amber" && agents.last?.label == "Blue · Remote")
    precondition(choice.ready && choice.prompt == "One\n\nThree")
    let requests = choice.requests(in: first)
    precondition(requests.compactMap { $0["agent"] as? String } == ["1", "2"])
    precondition(Set(requests.compactMap { $0["requestId"] as? String }).count == 2)
    for packet in requests {
      precondition(Set(packet.keys) == ["op","to","agent","messageIds","room","requestId","confirm"])
      precondition(packet["op"] as? String == "ask" && packet["confirm"] as? Bool == true)
      precondition(packet["messageIds"] as? [String] == ["1", "3"])
      precondition(packet["room"] as? String == "first")
    }
    precondition(choice.requests(in: new).isEmpty && choice.requests(in: global)[0]["room"] == nil)
    precondition(!AgentSelection(lines: lines, agents: []).ready && !AgentSelection(lines: [], agents: agents).ready)
    let long = ProfileReply.Line(id: "long", from: "a", name: "A", text: String(repeating: "x", count: 1996), agent: nil, attachment: nil)
    precondition(!AgentSelection(lines: [lines[0], long], agents: agents).ready)
    let emptyMedia = try decode("""
      {"messages":[{"id":"photo","from":"b","name":"Bay","text":"",
                    "attachment":{"mime":"image/png","bytes":49153}}]}
      """).messages!.first!
    precondition(emptyMedia.attachment?.title == "Photo")
    precondition(!AgentSelection(lines: [emptyMedia], agents: agents).ready)
    var raw = Data(repeating: 42, count: ChatMedia.chunk)
    raw.append(1)
    let upload = ChatUpload(mime: "image/png", bytes: raw)!
    let initial = upload.packet!
    precondition(Set(initial.keys) == ["op","upload","offset","bytes","mime","data"])
    precondition(initial["offset"] as? Int == 0 && initial["bytes"] as? Int == raw.count)
    precondition((initial["data"] as! String).utf8.count == 65536)
    let wrong = try decode(#"{"offset":1,"data":"AA=="}"#)
    precondition((try? upload.accept(wrong)) == nil && upload.offset == 0)
    precondition(upload.packet?["upload"] as? String == initial["upload"] as? String)
    let full = try decode(#"{"offset":49152}"#)
    try upload.accept(full)
    let last = upload.packet!
    precondition(last["data"] as? String == "AQ==" && last["offset"] as? Int == 49152)
    let final = try decode(#"{"offset":49153,"data":"AQ=="}"#)
    try upload.accept(final)
    precondition(upload.packet == nil)
    let media = emptyMedia.attachment!
    let part = try media.piece(final, at: 49152)
    precondition(part == Data([1]) && (try? media.piece(wrong, at: 0)) == nil)
    let short = try decode(#"{"offset":49152,"data":"AA=="}"#)
    precondition((try? media.piece(short, at: 0)) == nil)
    precondition(!ChatMedia(mime: "video/mp4", bytes: ChatMedia.limit + 1).valid)
    precondition(ChatUpload(mime: "application/pdf", bytes: raw) == nil && ChatUpload(mime: "audio/wav", bytes: Data()) == nil)
    for chat in [first, Conversation.start(team, scope: "stable")] {
      let message = upload.send(in: chat, caption: "")!
      precondition(message["attachment"] as? String == initial["upload"] as? String)
      precondition(message["text"] as? String == "" && message["data"] == nil)
      precondition(message["requestId"] as? String == upload.send(in: chat, caption: "")?["requestId"] as? String)
      if chat.isDraft { precondition(message["scope"] as? String == "stable" && message["start"] as? Bool == true) }
      else { precondition(message["room"] as? String == "first" && message["scope"] == nil) }
    }
    let context = "App · Gallery"
    precondition(ChatChoice.adding(context, to: "") == context)
    precondition(ChatChoice.adding(context, to: "Discuss") == "Discuss\n" + context)
    precondition(ChatChoice.adding(context, to: String(repeating: "x", count: 1999)) == nil)
    let sent = team.request("Hello")!
    precondition(sent["text"] as? String == "Hello")
    precondition(Set(sent.keys) == ["op", "to", "text", "requestId"])
    precondition(UUID(uuidString: sent["requestId"] as! String) != nil)
    precondition(sent["requestId"] as? String != team.request("Hello")?["requestId"] as? String)
    precondition(team.request(" ") == nil && team.request(String(repeating: "🪴", count: 1001)) == nil)
    let shared = try decode("""
      {"revision":"r","folder":{"id":"f","title":"Shared","parent":null},
       "rows":[{"id":"n","title":"A","kind":"note","by":"Ash"}],
       "note":{"id":"n","title":"A","text":"one","by":"Ash"}}
      """)
    let editing = ProfilePoll(me: nil, target: nil, generation: 7, folder: "f")
    precondition(editing.packet as? [String: String] == ["op": "list", "id": "f"])
    precondition(editing.action(shared) == .keep && editing.action(nil) == .clear)
    precondition(editing.action(directory) == .clear)
    let temporary = try decode(#"{"error":"Busy"}"#)
    precondition(editing.action(temporary) == .keep && opened.action(temporary) == .keep)
    precondition(opened.action(nil) == .clear && recent.action(nil) == .clear)
    let save = shared.write("save", title: "A", text: "two")!
    precondition(save["id"] as? String == "n" && save["revision"] as? String == "r")
    precondition(Set(save.keys) == ["op", "id", "title", "text", "revision"])
    let folder = shared.write("folder", title: "Plans", text: "")!
    precondition(folder["id"] as? String == "f" && folder["text"] == nil)
    precondition(shared.write("note", title: "New", text: "")?["id"] as? String == "f")
    precondition(shared.write("import", title: "A", text: "") == nil)
    precondition(shared.write("save", title: "", text: "") == nil)
    precondition(shared.write("note", title: "A", text: String(repeating: "x", count: 16001)) == nil)
    print("GUIDE_PASSED")
    print("iPhone profile message and Shared requests passed")
  }
}
