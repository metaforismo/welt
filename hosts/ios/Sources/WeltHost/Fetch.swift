import Foundation

// All delegate callbacks and byte accounting run on one serial queue per engine.
final class WeltFetch: NSObject, URLSessionDataDelegate, @unchecked Sendable {
    private let queue = OperationQueue()
    private var tasks = [Int: URLSessionTask]()
    private var pending = [Int: Int]()
    private var uploads = [Int: URL]()
    private weak var engine: WeltJSEngine?

    private lazy var pageSession = URLSession(configuration:.default,delegate:self,delegateQueue:queue)
    private lazy var appSession: URLSession = {
        let config = URLSessionConfiguration.default
        config.urlCache = nil
        config.requestCachePolicy = .reloadIgnoringLocalCacheData
        config.httpCookieStorage = .shared
        return URLSession(configuration:config,delegate:self,delegateQueue:queue)
    }()

    init(engine: WeltJSEngine) {
        self.engine = engine
        queue.maxConcurrentOperationCount = 1
    }

    private func send(_ id: Int, _ kind: String, _ value: Any) {
        engine?.receiveFetch(id,kind,value)
    }

    func start(_ id: Int, _ address: String, _ method: String, _ headers: [String:String], _ body: String, file: URL?) {
        queue.addOperation { [self] in
            guard let url = URL(string: address) else {
                if let file { try? FileManager.default.removeItem(at:file) }
                send(id,"error","Invalid URL")
                return
            }
            var req = URLRequest(url:url)
            req.httpMethod = method
            for (key,value) in headers { req.setValue(value,forHTTPHeaderField:key) }
            let session = req.value(forHTTPHeaderField:"x-welt-app") == nil ? pageSession : appSession
            let task: URLSessionTask
            if let file {
                uploads[id] = file
                task = session.uploadTask(with:req,fromFile:file)
            } else {
                if method != "GET" && method != "HEAD" { req.httpBody = Data(base64Encoded:body) }
                task = session.dataTask(with:req)
            }
            tasks[id] = task
            task.taskDescription = String(id)
            task.resume()
        }
    }

    func consume(_ id: Int, _ count: Int) {
        queue.addOperation { [self] in
            guard let task = tasks[id] else { return }
            if count < 0 { task.cancel(); return }
            pending[id,default:0] -= count
            if pending[id,default:0] < 262_144 && task.state == .suspended { task.resume() }
        }
    }

    func stop() { queue.addOperation { [self] in appSession.invalidateAndCancel(); pageSession.invalidateAndCancel() } }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse,
                    completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
        guard let id = Int(dataTask.taskDescription ?? "") else { completionHandler(.cancel); return }
        let http = response as? HTTPURLResponse
        let status = http?.statusCode ?? 200
        var headers = [String:String]()
        for (k,v) in http?.allHeaderFields ?? [:] {
            let name = String(describing:k).lowercased()
            headers[name] = name == "set-cookie" || name == "set-cookie2" ? "" : String(describing:v)
        }
        send(id,"headers",["status":status,"statusText":HTTPURLResponse.localizedString(forStatusCode:status),"headers":headers] as [String:Any])
        completionHandler(.allow)
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        guard let id = Int(dataTask.taskDescription ?? "") else { return }
        pending[id,default:0] += data.count
        if pending[id,default:0] > 1_048_576 && dataTask.state == .running { dataTask.suspend() }
        send(id,"data",data.base64EncodedString())
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        guard let id = Int(task.taskDescription ?? "") else { return }
        if let file = uploads.removeValue(forKey:id) { try? FileManager.default.removeItem(at:file) }
        tasks[id] = nil
        pending[id] = nil
        send(id,error == nil ? "done" : "error",error?.localizedDescription ?? "")
    }
}
