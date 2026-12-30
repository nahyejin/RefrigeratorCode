import WidgetKit
import SwiftUI

//  홈 화면 위젯 — 안드로이드(QuickWidgetProvider)와 같은 세 입구를 아이폰에도 둔다.
//
//  왜 이렇게 나뉘나:
//    · 작은(정사각형) 위젯은 **탭 영역을 하나만** 가질 수 있다(iOS 제약: widgetURL 하나).
//      그래서 작은 것은 가장 자주 쓰는 「쿡 AI」 하나로 두고, 아이콘 셋은 장식이 아니라
//      실제로 누를 수 있는 중간 크기에서 보여 준다.
//    · 중간(가로) 위젯은 Link 를 여러 개 넣을 수 있어 세 버튼을 각각 연결한다.
//
//  누르면 앱이 `com.cookmatch.app://camera|chat|plan` 으로 열리고, 웹 쪽
//  NativeShortcutBridge 가 받아서 각각 카메라 시트·쿡 AI 대화창·이번 주 식단으로 보낸다
//  (안드로이드와 같은 주소를 쓴다 — 한쪽만 바뀌는 일이 없게).
//
//  색: 흰 카드 + 옅은 회색 둥근 네모 타일 + 잉크색 아이콘. 다크 모드에서는 진회색 카드로 뒤집는다
//  (안드로이드 values-night 와 같은 값).

// MARK: - 색·문구

private enum W {
    static let card = Color(UIColor { $0.userInterfaceStyle == .dark
        ? UIColor(red: 0.114, green: 0.114, blue: 0.125, alpha: 1)   // #1D1D20
        : UIColor.white })
    static let circle = Color(UIColor { $0.userInterfaceStyle == .dark
        ? UIColor(red: 0.180, green: 0.180, blue: 0.200, alpha: 1)   // #2E2E33
        : UIColor(red: 0.945, green: 0.945, blue: 0.957, alpha: 1) }) // #F1F1F4
    static let icon = Color(UIColor { $0.userInterfaceStyle == .dark
        ? UIColor(red: 0.949, green: 0.945, blue: 0.929, alpha: 1)   // #F2F1ED
        : UIColor(red: 0.102, green: 0.102, blue: 0.118, alpha: 1) }) // #1A1A1E
    static let label = Color(UIColor { $0.userInterfaceStyle == .dark
        ? UIColor(red: 0.663, green: 0.663, blue: 0.698, alpha: 1)   // #A9A9B2
        : UIColor(red: 0.353, green: 0.353, blue: 0.388, alpha: 1) }) // #5A5A63

    static let camera = URL(string: "com.cookmatch.app://camera")!
    static let chat   = URL(string: "com.cookmatch.app://chat")!
    static let plan   = URL(string: "com.cookmatch.app://plan")!
    static let season = URL(string: "com.cookmatch.app://season")!
    static func ask(_ key: String) -> URL { URL(string: "com.cookmatch.app://chat?ask=\(key)")! }

    static let track = Color(UIColor { $0.userInterfaceStyle == .dark
        ? UIColor(red: 0.204, green: 0.204, blue: 0.227, alpha: 1)   // #34343A
        : UIColor(red: 0.902, green: 0.902, blue: 0.918, alpha: 1) }) // #E6E6EA
    static let down = Color(UIColor { $0.userInterfaceStyle == .dark
        ? UIColor(red: 0.435, green: 0.659, blue: 1.0, alpha: 1)     // #6FA8FF
        : UIColor(red: 0.122, green: 0.435, blue: 0.922, alpha: 1) }) // #1F6FEB
}

// MARK: - 타임라인 (내용이 고정이라 한 칸이면 충분하다)

struct CookMatchEntry: TimelineEntry {
    let date: Date
}

struct CookMatchProvider: TimelineProvider {
    func placeholder(in context: Context) -> CookMatchEntry { CookMatchEntry(date: Date()) }

    func getSnapshot(in context: Context, completion: @escaping (CookMatchEntry) -> Void) {
        completion(CookMatchEntry(date: Date()))
    }

    /// 바뀌는 내용이 없으므로 다시 그릴 필요가 없다(.never) — 배터리를 쓰지 않는다.
    func getTimeline(in context: Context, completion: @escaping (Timeline<CookMatchEntry>) -> Void) {
        completion(Timeline(entries: [CookMatchEntry(date: Date())], policy: .never))
    }
}

// MARK: - 조각

/// 버튼 하나 = 옅은 회색 **둥근 네모 타일**(안드로이드 widget_tile_bg 와 같은 모양·색).
/// 동그라미 아이콘 + 아래 글자로 두면 버튼 영역이 모호하고 칸 맞추기가 어려웠다(2026-09-23 사용자 지적).
/// 타일이 주어진 칸을 꽉 채워서, 여러 개를 놓으면 저절로 같은 그리드에 선다.
private struct Tile: View {
    let systemName: String
    let title: String
    var horizontal = false
    var iconSize: CGFloat = 20
    var textSize: CGFloat = 12

    var body: some View {
        ZStack {
            RoundedRectangle(cornerRadius: 14, style: .continuous).fill(W.circle)
            if horizontal {
                HStack(spacing: 8) { icon; label }
            } else {
                VStack(spacing: 6) { icon; label }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private var icon: some View {
        Image(systemName: systemName)
            .font(.system(size: iconSize, weight: .semibold))
            .foregroundColor(W.icon)
    }

    private var label: some View {
        Text(title)
            .font(.system(size: textSize))
            .foregroundColor(W.label)
            .lineLimit(1)
            .minimumScaleFactor(0.8)
    }
}

private enum Icon {
    static let camera = "camera.fill"
    static let chat = "fork.knife"   // 앱 하단 탭의 쿡 AI 와 같은 포크·나이프(iOS 15+)
    static let plan = "calendar.badge.checkmark"
}

// MARK: - 정사각형(작은) 위젯 — 탭 하나

/// 윗줄 넓은 「쿡 AI」 타일 + 아랫줄 「재료 찍기」·「식단 짜기」 타일 — 줄 높이·간격(8pt)이 같아 한 그리드에 선다.
struct CookMatchSmallView: View {
    var body: some View {
        VStack(spacing: 8) {
            Tile(systemName: Icon.chat, title: "쿡 AI", horizontal: true, iconSize: 18, textSize: 14)
            HStack(spacing: 8) {
                Tile(systemName: Icon.camera, title: "재료 찍기", iconSize: 18)
                Tile(systemName: Icon.plan, title: "식단 짜기", iconSize: 18)
            }
        }
        // 작은 위젯은 탭 영역이 하나뿐이라 전체를 「쿡 AI」로 연결한다.
        // 재료 찍기·식단 짜기은 눌러도 같은 곳으로 가므로, 그 둘을 각각 쓰려면 가로 위젯을 쓴다.
        .widgetURL(W.chat)
    }
}

// MARK: - 재료 찍기(작은) 위젯 — 타일 하나

/// 「재료 찍기」 하나만(2026-09-23 요청). 누르면 사진으로 재료 담기 시트가 바로 열린다.
struct CookMatchCameraView: View {
    var body: some View {
        Tile(systemName: Icon.camera, title: "재료 찍기", iconSize: 30, textSize: 14)
            .widgetURL(W.camera)
    }
}

// MARK: - 가로(중간) 위젯 — 타일마다 다른 곳으로

struct CookMatchMediumView: View {
    var body: some View {
        HStack(spacing: 8) {
            Link(destination: W.camera) { Tile(systemName: Icon.camera, title: "재료 찍기", iconSize: 22) }
            Link(destination: W.chat) { Tile(systemName: Icon.chat, title: "쿡 AI", iconSize: 22) }
            Link(destination: W.plan) { Tile(systemName: Icon.plan, title: "식단 짜기", iconSize: 22) }
        }
    }
}

// MARK: - 쿡 AI(중간) 위젯 — 물어보는 칸 + 바로 묻는 말 셋 (2026-12-30)

/// 위젯 안에서는 글자를 입력할 수 없어 칸을 누르면 앱의 쿡 AI 가 열린다. 아래 셋은 그 말이 입력칸에 채워진 채로 열린다
/// (보내기는 앱에서 직접 — 한 번 물을 때마다 횟수가 줄어서). 안드로이드 AiWidgetProvider 와 같은 모양·주소.
///
/// 아이폰 중간 위젯은 크기가 정해져 있어(더 얇게 못 한다) 버튼을 칸에 꽉 채우지 않고 높이를 정해 둔다 —
/// 꽉 채웠더니 버튼이 너무 커 보였다(2026-12-30 사용자 지적, 안드로이드는 4×1 로 줄임).
struct CookMatchAIView: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 6) {
                Image(systemName: Icon.chat).font(.system(size: 14, weight: .semibold)).foregroundColor(W.icon)
                Text("쿡 AI").font(.system(size: 14, weight: .semibold)).foregroundColor(W.icon)
            }
            Link(destination: W.chat) {
                HStack(spacing: 8) {
                    Text("오늘 뭐 해 먹을까요?")
                        .font(.system(size: 15))
                        .foregroundColor(W.label)
                        .lineLimit(1)
                        .minimumScaleFactor(0.8)
                    Spacer(minLength: 0)
                    Image(systemName: "arrow.up")
                        .font(.system(size: 13, weight: .bold))
                        .foregroundColor(W.card)
                        .frame(width: 30, height: 30)
                        .background(Circle().fill(W.icon))
                }
                .padding(.leading, 14)
                .padding(.trailing, 6)
                .frame(maxWidth: .infinity)
                .frame(height: 42)
                .background(Capsule().stroke(W.track, lineWidth: 1.2))
            }
            HStack(spacing: 6) {
                chip("냉장고 재료로", "fridge")
                chip("임박 재료로", "expiry")
                chip("일주일 식단", "plan")
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private func chip(_ title: String, _ key: String) -> some View {
        Link(destination: W.ask(key)) {
            Text(title)
                .font(.system(size: 13))
                .foregroundColor(W.icon)
                .lineLimit(1)
                .minimumScaleFactor(0.8)
                .padding(.horizontal, 6)
                .frame(maxWidth: .infinity)
                .frame(height: 34)
                .background(Capsule().fill(W.circle))
        }
    }
}

// MARK: - 제철 밥상(작은) 위젯 — 지금 싼 제철 재료 (2026-12-30)

/// 시세는 누구에게나 같은 공개 값이라 위젯이 서버에서 직접 받는다(로그인 불필요). 앱의 제철 밥상과 같은 주소·같은 기준(예년 대비).
struct SeasonItem: Codable, Hashable {
    let name: String
    let pct: Int
    let season: String?
}

private struct SeasonResponse: Codable {
    let falling: [SeasonItem]
    let as_of: String?
}

struct SeasonEntry: TimelineEntry {
    let date: Date
    let items: [SeasonItem]
    let asOf: String
    /// 아직 한 번도 못 받았다
    var loading = false
}

struct SeasonProvider: TimelineProvider {
    private static let api = URL(string:
        "https://refrigeratorcode-production.up.railway.app/api/recipes/cheap?basis=normal&period_type=all&size=1")!
    private static let cacheKey = "cookmatch_season_last"

    private static let sample = SeasonEntry(date: Date(), items: [
        SeasonItem(name: "굴", pct: 27, season: "11~2월"), SeasonItem(name: "배추", pct: 18, season: "11~2월"),
    ], asOf: "")

    func placeholder(in context: Context) -> SeasonEntry { Self.sample }

    func getSnapshot(in context: Context, completion: @escaping (SeasonEntry) -> Void) {
        if context.isPreview { completion(Self.sample); return }
        completion(Self.entry(from: UserDefaults.standard.data(forKey: Self.cacheKey)))
    }

    /// 시세는 하루 한 번 바뀐다 — 여섯 시간마다, 못 받으면 한 시간 뒤에 다시. 못 받은 동안은 마지막 값을 보인다.
    func getTimeline(in context: Context, completion: @escaping (Timeline<SeasonEntry>) -> Void) {
        var request = URLRequest(url: Self.api)
        request.timeoutInterval = 15
        URLSession.shared.dataTask(with: request) { data, response, _ in
            var fresh: Data?
            if let data = data, (response as? HTTPURLResponse)?.statusCode == 200,
               (try? JSONDecoder().decode(SeasonResponse.self, from: data)) != nil {
                fresh = data
                UserDefaults.standard.set(data, forKey: Self.cacheKey)
            }
            let entry = Self.entry(from: fresh ?? UserDefaults.standard.data(forKey: Self.cacheKey))
            let next = Date().addingTimeInterval(fresh == nil ? 3600 : 6 * 3600)
            completion(Timeline(entries: [entry], policy: .after(next)))
        }.resume()
    }

    private static func entry(from data: Data?) -> SeasonEntry {
        guard let data = data, let r = try? JSONDecoder().decode(SeasonResponse.self, from: data) else {
            return SeasonEntry(date: Date(), items: [], asOf: "", loading: true)
        }
        let inSeason = r.falling.filter { !($0.season ?? "").isEmpty }
        return SeasonEntry(date: Date(), items: Array(inSeason.prefix(3)), asOf: r.as_of ?? "")
    }
}

struct SeasonView: View {
    let entry: SeasonEntry

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("지금 싼 제철 재료")
                .font(.system(size: 12))
                .foregroundColor(W.label)
            if entry.items.isEmpty {
                Text(entry.loading ? "시세를 불러오고 있어요" : "오늘은 크게 내린 재료가 없어요")
                    .font(.system(size: 14, weight: .medium))
                    .foregroundColor(W.icon)
            } else {
                ForEach(entry.items, id: \.self) { item in
                    HStack(spacing: 4) {
                        Text(item.name)
                            .foregroundColor(W.icon)
                            .lineLimit(1)
                            .minimumScaleFactor(0.8)
                        Spacer(minLength: 0)
                        Text("▼\(item.pct)%").foregroundColor(W.down)
                    }
                    .font(.system(size: 16, weight: .bold))
                }
            }
            Spacer(minLength: 0)
            if !entry.items.isEmpty, entry.asOf.count == 10 {
                Text("예년 대비 · KAMIS \(entry.asOf.suffix(5).replacingOccurrences(of: "-", with: "."))")
                    .font(.system(size: 10))
                    .foregroundColor(W.label)
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .widgetURL(W.season)
    }
}

// MARK: - 위젯 정의

/// iOS 17 부터는 위젯이 스스로 배경을 칠해야 한다(containerBackground). 그 아래 버전은 기존처럼 배경을 깐다.
private extension View {
    @ViewBuilder func cookMatchBackground() -> some View {
        if #available(iOSApplicationExtension 17.0, *) {
            self.containerBackground(W.card, for: .widget)
        } else {
            // iOS 16 이하는 시스템 여백이 없어서 iOS 17 기본 여백(약 16pt)과 비슷하게 직접 준다
            ZStack { W.card; self.padding(16) }
        }
    }
}

struct CookMatchQuickWidget: Widget {
    let kind = "CookMatchQuickWidget"

    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: CookMatchProvider()) { _ in
            CookMatchMediumView().cookMatchBackground()
        }
        .configurationDisplayName("쿡매치 (가로)")
        .description("재료 찍기·쿡 AI·식단 짜기 바로 열기")
        .supportedFamilies([.systemMedium])
    }
}

struct CookMatchSmallWidget: Widget {
    let kind = "CookMatchSmallWidget"

    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: CookMatchProvider()) { _ in
            CookMatchSmallView().cookMatchBackground()
        }
        .configurationDisplayName("쿡매치 (정사각형)")
        .description("누르면 쿡 AI가 바로 열려요")
        .supportedFamilies([.systemSmall])
    }
}

struct CookMatchCameraWidget: Widget {
    let kind = "CookMatchCameraWidget"

    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: CookMatchProvider()) { _ in
            CookMatchCameraView().cookMatchBackground()
        }
        .configurationDisplayName("쿡매치 (재료 찍기)")
        .description("누르면 바로 재료 사진 찍기")
        .supportedFamilies([.systemSmall])
    }
}

struct CookMatchAIWidget: Widget {
    let kind = "CookMatchAIWidget"

    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: CookMatchProvider()) { _ in
            CookMatchAIView().cookMatchBackground()
        }
        .configurationDisplayName("쿡 AI")
        .description("냉장고 재료로 뭐 해 먹을지 바로 물어보기")
        .supportedFamilies([.systemMedium])
    }
}

struct CookMatchSeasonWidget: Widget {
    let kind = "CookMatchSeasonWidget"

    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: SeasonProvider()) { entry in
            SeasonView(entry: entry).cookMatchBackground()
        }
        .configurationDisplayName("제철 밥상")
        .description("지금 싼 제철 재료를 보여 줘요")
        .supportedFamilies([.systemSmall])
    }
}

@main
struct CookMatchWidgetBundle: WidgetBundle {
    var body: some Widget {
        CookMatchAIWidget()             // 쿡 AI 에 바로 묻기(중간)
        CookMatchSeasonWidget()         // 제철 밥상(작은)
        CookMatchQuickWidget()
        CookMatchSmallWidget()
        CookMatchCameraWidget()         // 재료 찍기 하나(작은)
        CookMatchCalendarWidget()       // CookMatchCalendarWidget.swift — 마이캘린더(중간)
        CookMatchCalendarLargeWidget()  // 마이캘린더(크게)
    }
}
