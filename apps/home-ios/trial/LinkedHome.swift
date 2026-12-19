import SwiftUI
import CryptoKit
import Security

private struct Link: Codable {
    let address: String
    let pin: String
    let token: String
    let edit: Bool

    init(_ code: String) throws {
        let fields = code.trimmingCharacters(in:.whitespacesAndNewlines).components(separatedBy:":")
        guard fields.count == 5, fields[0]=="CG1", IPv4Address(fields[1]) != nil,
              let port = UInt16(fields[2]), port > 0,
              fields[3...].allSatisfy({$0.count==64 && $0.allSatisfy(\.isHexDigit)}) else {throw LinkError.code}
        address = "https://"+fields[1]+":"+String(port)
        pin = fields[3]
        token = fields[4]
        edit = false
    }

    init(_ invitation:Link, _ response:Grant) {
        address=invitation.address;pin=invitation.pin;token=response.token;edit=response.edit
    }
    private static var query: [String:Any] {
        [kSecClass as String:kSecClassGenericPassword, kSecAttrService as String:"garden.crux.home",kSecAttrAccount as String:"paired-owner"]
    }
    static func load() -> Link? {
        var data:CFTypeRef?
        var request=query
        request[kSecReturnData as String]=true
        guard SecItemCopyMatching(request as CFDictionary,&data)==errSecSuccess,let bytes=data as? Data else{return nil}
        return try? JSONDecoder().decode(Link.self,from:bytes)
    }
    static func remove() {SecItemDelete(query as CFDictionary)}
    func store() throws {
        var values=Self.query
        values[kSecAttrAccessible as String]=kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        values[kSecValueData as String]=try JSONEncoder().encode(self)
        guard SecItemAdd(values as CFDictionary,nil)==errSecSuccess else{throw LinkError.storage}
    }
    func call<T:Decodable>(_ path:String, body:[String:Any]?=nil) async throws -> T {
        guard let url=URL(string:address+path) else{throw LinkError.code}
        var request=URLRequest(url:url,timeoutInterval:18)
        request.setValue("Bearer "+token,forHTTPHeaderField:"Authorization")
        if let body {
            request.httpMethod="POST"
            request.httpBody=try JSONSerialization.data(withJSONObject:body)
            request.setValue("application/json",forHTTPHeaderField:"Content-Type")
        }
        let session=URLSession(configuration:.ephemeral,delegate:HomeTrust(pin),delegateQueue:nil)
        defer {session.invalidateAndCancel()}
        let (bytes,response)=try await session.data(for:request)
        switch (response as? HTTPURLResponse)?.statusCode {
        case 200:return try JSONDecoder().decode(T.self,from:bytes)
        case 403:throw LinkError.access
        case 409:throw LinkError.conflict
        default:throw LinkError.rejected
        }
    }
}
import Network
private struct Grant: Decodable {let token:String;let edit:Bool}
private enum LinkError: LocalizedError {
    case code,storage,access,conflict,rejected
    var errorDescription:String? {
        switch self {
        case .code:return "Paste the full pairing code from Home."
        case .storage:return "Couldn’t save this device in Keychain. Revoke it in Home."
        case .access:return "This code expired or access was revoked. Pair again from Home."
        case .conflict:return "Files changed. Copy your draft, cancel and refresh before retrying."
        case .rejected:return "Home couldn’t complete this request. Check Files on the desktop."
        }
    }
}
private final class HomeTrust: NSObject, URLSessionTaskDelegate {
    let pin:String
    init(_ pin:String){self.pin=pin}
    func urlSession(_ session:URLSession,didReceive challenge:URLAuthenticationChallenge,
                    completionHandler:@escaping (URLSession.AuthChallengeDisposition, URLCredential?)->Void) {
        guard challenge.protectionSpace.authenticationMethod==NSURLAuthenticationMethodServerTrust,
              let trust=challenge.protectionSpace.serverTrust,
              let leaf=(SecTrustCopyCertificateChain(trust) as? [SecCertificate])?.first,
              SHA256.hash(data: SecCertificateCopyData(leaf) as Data).map({String(format:"%02x",$0)}).joined()==pin
        else {completionHandler(.cancelAuthenticationChallenge,nil);return}
        completionHandler(.useCredential,URLCredential(trust:trust))
    }
    func urlSession(_ session:URLSession,task:URLSessionTask,willPerformHTTPRedirection response:HTTPURLResponse,
                    newRequest request:URLRequest,completionHandler:@escaping(URLRequest?)->Void){completionHandler(nil)}
}

private struct Shelf:Decodable {
    struct Page:Decodable {let start,total,limit:Int;let ids:[String]}
    struct Row:Decodable,Identifiable {
        let id,title:String
        let parent,text:String?
        let garden,canCreate,modifiable:Bool
        let tags:[String]?
        var pearl:GardenItem {GardenItem(id:id,title:title,parent:parent,garden:garden,links:[])}
    }
    let revision:String
    let items:[Row]
    let shelf:Page?
}

struct LinkedHome:View {
    static var paired: Bool { Link.load() != nil }
    @Environment(\.dismiss) private var dismiss
    @State private var link=Link.load()
    @State private var code=""
    @State private var data:Shelf?
    @State private var focus=""
    @State private var mode=0
    @State private var op=""
    @State private var title=""
    @State private var draft=""
    @State private var busy=false
    @State private var notice=""
    @State private var graphStart=0

    private func perform(_ task:@escaping () async throws ->Void){
        guard !busy else{return}
        busy=true;notice=""
        Task { @MainActor in
            defer {busy=false}
            do {try await task()} catch {notice=error.localizedDescription}
        }
    }
    private func read(_ home:Link,_ id:String,_ start:Int=0) async throws {
        let next:Shelf=try await home.call("/api/shelf?id="+id+"&start="+String(start))
        data=next;focus=id;graphStart=0
    }
    private func browse(_ id:String,_ start:Int=0) {
        guard let link else{return}
        perform{try await read(link,id,start)}
    }
    private func save(_ item:Shelf.Row) {
        guard let link,let data else{return}
        let body:[String:Any]=["op":op,"revision":data.revision,"id":item.id,"title":title,"garden":false,"text":draft,"parent":item.parent ?? ""]
        perform {
            let _:Shelf=try await link.call("/api/shelf",body:body)
            op="";self.data=nil
            try await read(link,item.id)
        }
    }
    @ViewBuilder private func files(_ data:Shelf,_ item:Shelf.Row) -> some View {
        let children=data.items.filter{$0.parent==item.id}
        if !op.isEmpty {
            if op=="create"{TextField("Name",text:$title).textFieldStyle(.roundedBorder)}
            TextField(op=="syncTags" ? "Tags, separated by commas":"Note",text:$draft,axis:.vertical)
                .accessibilityIdentifier("liveDraft").lineLimit(3...12).padding().background(glass,in:RoundedRectangle(cornerRadius:20))
            HStack {Button("Cancel"){op=""};Spacer();Button("Save"){save(item)}.buttonStyle(.borderedProminent)}
        }else{
            if let parent=item.parent{Button("Up"){browse(parent)}}
            Text(item.title).font(.largeTitle)
            Picker("View",selection:$mode){Text("Files").tag(0);Text("Graph").tag(1);Text("Meta").tag(2)}.pickerStyle(.segmented)
            if mode==1 {
                let near=(data.items.filter{$0.id==item.parent}+children)
                PearlGraph(current:item.pearl,neighbors:Array(near.dropFirst(graphStart).prefix(6)).map(\.pearl),select:{browse($0)}).frame(height:370)
                HStack {
                    if graphStart>0{Button("Previous group"){graphStart-=6}}
                    if graphStart+6<near.count{Button("Next group"){graphStart+=6}}
                }
            }else{
                if mode==2{
                    Text(item.garden ? "Folder" : item.text == nil ? "File":"Note")
                    Text((item.tags ?? []).map{"#"+$0}.joined(separator:" "))
                }
                if let text=item.text{Text(text).textSelection(.enabled)}
                if link?.edit==true{
                    HStack {
                        if item.canCreate{Button("New note"){op="create";title="";draft=""}}
                        if item.modifiable && item.text != nil{Button("Edit note"){op="edit";draft=item.text ?? ""}}
                        if item.modifiable{Button("Tags"){op="syncTags";draft=(item.tags ?? []).joined(separator:", ")}}
                    }.buttonStyle(.bordered)
                }
                if mode==0{
                    ForEach(children){child in
                        Button {browse(child.id)} label:{
                            HStack {Pearl(item:child.pearl,diameter:18);Text(child.title);Spacer();Image(systemName:"chevron.right")}.padding()
                                .background(glass,in:RoundedRectangle(cornerRadius:20))
                        }
                    }
                }
            }
            if let page=data.shelf,item.garden{
                HStack{
                    if page.start>0{Button("Previous"){browse(item.id,max(0,page.start-page.limit))}}
                    if page.start+page.limit<page.total{Button("Next"){browse(item.id,page.start+page.limit)}}
                }
            }
        }
    }
    var body:some View {
        NavigationStack {
            ScrollView {
                LazyVStack(alignment:.leading,spacing:16){
                    if busy {ProgressView()}
                    if !notice.isEmpty{Text(notice).textSelection(.enabled)}
                    if link==nil{
                        Text("In Home, open Files in your browser and choose Devices. Paste the private code on the same Wi-Fi network.")
                        SecureField("Pairing code",text:$code).textInputAutocapitalization(.never).autocorrectionDisabled().textFieldStyle(.roundedBorder)
                        Button("Pair device"){
                            perform{
                                let invitation=try Link(code)
                                let grant:Grant=try await invitation.call("/api/pair",body:[:])
                                let home=Link(invitation,grant)
                                try home.store();link=home;code=""
                                try await read(home,"")
                            }
                        }.buttonStyle(.borderedProminent)
                    }else{
                        if let data,let item=data.items.first(where:{$0.id==focus}) ?? data.items.first{files(data,item)}
                        if op.isEmpty{
                            Button("Refresh"){browse(focus)}
                            Button("Forget on this phone",role:.destructive){Link.remove();link=nil;data=nil;notice="";focus=""}
                        }
                    }
                }.padding().disabled(busy)
            }.background(GardenSky().ignoresSafeArea()).navigationTitle("Home").navigationBarTitleDisplayMode(.inline)
            .toolbar{Button("Close"){dismiss()}.disabled(!op.isEmpty || busy)}
        }.interactiveDismissDisabled(!op.isEmpty || busy).tint(ink)
        .onAppear{if link != nil && data==nil{browse("")}}
    }
}
