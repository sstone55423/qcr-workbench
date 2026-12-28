# Yapay Zekâ Yönetişimi

> İngilizce orijinalin (`AI-GOVERNANCE.md`) çevirisidir; bağlayıcı olan İngilizce sürümdür.

QCR Workbench, isteğe bağlı olarak yapay zekâ modelleri kullanabilir. NIST AI
RMF, ISO/IEC 42001 ve EU AI Act çerçevesinde bu uygulama, üçüncü taraf genel
amaçlı modellerin **dağıtıcısıdır** (deployer), sağlayıcısı değildir: hiçbir
model içermez ve hiçbir şey eğitmez; kullanılan her modeli kullanıcı seçer.
Çoğu sağlayıcıda kimlik bilgilerini de kullanıcı verir. Tek istisna,
barındırılan sitenin ücretsiz seçeneğidir: burada siteyi işleten kişi, üçüncü
taraf bir modeli anahtarsız olarak kullanıma sunar (ilke 5).

## İlkeler (yalnızca politikayla değil, kodda uygulanır)

1. **Matematiği asla yapay zekâ yapmaz.** Her nicel sonuç — FAIR ayrıştırması,
   beklenen kayıp, Monte Carlo istatistikleri, önlem ekonomisi —
   `src/lib/qcr/` içinde deterministik olarak hesaplanır. Yapay zekâ istemleri,
   zaten hesaplanmış rakamları *gömer* (`src/lib/qcr/aiFeatures.js`) ve modele
   sayı uydurmaması veya yeniden hesaplamaması talimatını verir. Bir yapay zekâ
   kesintisi analizde hiçbir şeyi değiştirmez.
2. **Modele giren her şey için döngüde insan.** Yapay zekânın önerdiği kapsam
   varsayımları arayüzde bekletilir ve senaryoya yalnızca kullanıcı her birini
   tek tek kabul ettiğinde girer. Yapay zekâ anlatısı, rapora eklenmiş etiketli
   bir taslaktır; tahminleri, sonuçları veya senaryo kapsamını asla
   değiştirmez.
3. **Şeffaflık ve kaynak kaydı** (EU AI Act Md. 50 deseni). Her yapay zekâ
   çıktısı, açık bir yapay zekâ bildirimi şeridiyle görüntülenir; sağlayıcı,
   model ve zaman damgası, kaydedilen anlatıya damgalanır, arayüzde gösterilir,
   denetim günlüğüne yazılır ve indirilen raporun bildirim bölümüne eklenir.
4. **Bayatlama tespiti.** Anlatı, taslağının oluşturulduğu girdilerin bir
   karmasını (hash) saklar; model veya varsayımlar sonradan değişirse arayüz,
   anlatıyı yeniden taslak oluşturulana kadar bayat olarak işaretler (FAIR
   tahmini düzenlemeleri ise anlatıyı doğrudan siler).
5. **Mimariyle gizlilik.** Kullanıcının kendi anahtarıyla yapılan yapay zekâ
   çağrıları, doğrudan tarayıcıdan kullanıcının seçtiği sağlayıcıya gider —
   vekil sunucu yok, aracı yok, günlükleme katmanı yok. Tamamen yerel
   seçenekler (WebGPU üzerinde WebLLM, Chrome yerleşik yapay zekâ, yerel
   Ollama) birinci sınıftır ve tüm içeriği cihaz üstünde tutar. Barındırılan
   sitede, açıkça seçilmesi gereken bir istisna vardır: ücretsiz ve anahtarsız
   Cloudflare Workers AI seçeneği, istemi sitenin kendi sunucusu üzerinden
   Cloudflare'e gönderir. Bu sunucu istemin veya yanıtın kopyasını tutmaz ve
   ikisini de günlüğe yazmaz. Uygulama, seçeneğin ilk kullanımından önce
   kullanıcıdan bunu onaylamasını ister ve siteyi işleten kişi seçeneği
   Avrupa'daki ziyaretçiler için kapatabilir. Hiçbir istem, hiçbir sağlayıcıya
   risk sahibinin adını taşımaz. Bkz. `DATA-PRIVACY.md`.
6. **Sessiz yönlendirme yok.** Kullanıcının seçtiği sağlayıcı kullanılır ya da
   çağrı başarısız olur; uygulama asla başka bir sağlayıcıya geçmez, böylece
   bir istem kullanıcının seçmediği bir yere gidemez. "Otomatik" seçiliyken
   uygulama, kullanıcının kurduğu ilk sağlayıcıyı kullanır ve ücretsiz
   Cloudflare seçeneğini asla seçmez.
7. **Denetlenebilirlik.** Her yapay zekâ üretimi, sağlayıcıyı adlandıran bir
   `AuditEvent` (kategori `ai`) yazar; böylece bir denetçi, nelerin yapay zekâ
   destekli olduğunu yeniden kurgulayabilir.

## Yapay zekâ ne için kullanılır

| Özellik | Gönderilen girdi | Çıktının ele alınışı |
|---|---|---|
| Yönetici anlatısı taslağı | Senaryo kapsam metni + hesaplanmış rakamlar | Kaynak kaydı + girdi karmasıyla saklanır; bildirimle görüntülenir; rapor dışa aktarımına açık bir bildirim başlığı altında eklenir |
| Varsayım önerileri | Senaryo kapsam metni + mevcut varsayımlar + getirilen benzer örnek senaryolar (uygulamayla birlikte gelen başvuru içeriği) | Bekletilir; her öneri kullanıcının açık kabulünü gerektirir |
| Önlem önerileri | Senaryo kapsam metni + hesaplanmış temel rakamlar + mevcut önlem adları + kontrol kataloğundan getirilen girdiler (uygulamayla birlikte gelen başvuru içeriği) | Bekletilir; bir öneriyi kabul etmek, analistin incelemesi, ayarlaması ve açıkça kaydetmesi için öneriyi önlem formunda önceden doldurulmuş olarak açar (denetim günlüğüne kaydedilir); önlem ekonomisi her zaman kaydedilenden deterministik olarak yeniden hesaplanır |
| Bağlantı testi (Ayarlar) | Sabit bir test cümlesi; senaryo içeriği yok | Sağlayıcının yanıt verip vermediğini gösterir; hiçbir şey kaydedilmez |

Öneri istemleri, **uygulamayla birlikte gelen** başvuru içeriği üzerinde
yapılan getirmeyle temellendirilir (örnek senaryolar ve tipik etkinlik
aralıkları içeren, özenle derlenmiş bir kontrol kataloğu — bunlar ölçüm değil,
planlama için kestirim kurallarıdır). Getirme, tarayıcıda yapılan deterministik
bir sözcük eşleştirmesidir: hiçbir dış bilgi hizmeti çağrılmaz, cihazdan fazladan
hiçbir şey çıkmaz ve getirilen metin modele yalnızca kullanıcının başlattığı
aynı istemin içinde ulaşır. Bu temellendirme yukarıdaki kuralları değiştirmez —
önerilen sayılar, bir insan onları inceleyip kaydedene kadar taslak olarak
kalır.

## Yapay zekâ ne için **kullanılmaz**

- Beş FAIR faktörünü tahmin etmek veya değiştirmek
- Herhangi bir hesaplama, simülasyon veya karşılaştırma
- Otomatik veya zamanlanmış herhangi bir şey — her yapay zekâ çağrısı bir
  kullanıcı tıklamasıdır

## Workbench'i kullanan yapay zekâ asistanları (MCP)

Workbench, hesaplamalarını dışarıdaki bir yapay zekâ asistanının
çağırabileceği araçlar olarak da sunar: barındırılan sitede uzak bir MCP
sunucusu ve tarayıcı içinde deneysel WebMCP araçları. Bu, ilke 1'in öbür
taraftan görünüşüdür. Asistan girdileri verir ve uygulamanın kullandığı aynı
deterministik işlevlerle hesaplanmış rakamları alır; böylece hiçbir sayıyı
kendisi tahmin etmek zorunda kalmaz.

- Uzak araçlar saf hesaplamalardır. Kullanıcının sakladığı hiçbir şeyi
  okuyamaz veya değiştiremezler.
- Tarayıcı içi araçlar ayrıca açık projenin senaryolarını listeleyebilir ve
  adımlar arasında geçebilir. Bir tahmini değiştiremez, hiçbir şeyi
  kaydedemezler.
- Kullanıcı bir asistan bağlamadıkça veya tarayıcı içi araçları açmadıkça
  ikisi de kullanılmaz.

## Kullanıcının kabul ettiği artık riskler

- **Model hatası**: anlatılar, hesaplanmış sonuçları yanlış niteleyebilir;
  bildirim şeridi bunu belirtir ve rapor tablolarındaki sayılar bağlayıcı
  olmaya devam eder. Bağlı bir asistanın, araçların döndürdüğü rakamlar
  hakkında söyledikleri için de aynısı geçerlidir.
- **Sağlayıcıya maruziyet**: bir bulut sağlayıcısının kullanılması, senaryo
  metnini, kullanıcının o sağlayıcıyla kendi sözleşmesi kapsamında ona
  gönderir. Ücretsiz Cloudflare seçeneğinde böyle bir sözleşme yoktur: metin,
  barındırılan sitenin sunucusundan geçerek siteyi işletenin hesabı altında
  Cloudflare'e gider. Düzenlemeye tabi, gizli veya kişisel içerik için cihaz
  üstü seçenekler kullanılmalıdır.
- **Paylaşılan ücretsiz hizmet**: ücretsiz seçeneğin, tüm ziyaretçilerin
  paylaştığı günlük bir kotası vardır; meşgul olabilir veya tükenmiş olabilir.
  Analizin hiçbir bölümü ona bağlı değildir.
