# Veri Gizliliği

> İngilizce orijinalin (`DATA-PRIVACY.md`) çevirisidir; bağlayıcı olan İngilizce sürümdür.

Yürürlük tarihi: 2026-12-27.

QCR Workbench, **risk verilerinizin siz bir işlem yapmadan cihazınızdan
ayrılamayacağı** şekilde tasarlanmıştır. Bu belge sitenin gizlilik
bildirimidir: verilerin nerede bulunduğunun ve izleyebileceği her yolun
eksiksiz envanteridir.

Belge, uygulamayı qcr-workbench.org adresinde barındırıldığı hâliyle anlatır.
Başka bir yerde barındırılan bir kopya tarayıcınızda aynı şekilde çalışır;
ancak o kopyanın sunucusunun neleri kaydettiği, onu barındırana bağlıdır.

## Kim sorumludur

QCR Workbench ve qcr-workbench.org sitesi, Amerika Birleşik Devletleri'nde
Scott Thomas Stone tarafından işletilmektedir. Gizlilikle ilgili her türlü
soru veya talep için support@qcr-workbench.org adresine yazın.

## Veriler nerede bulunur

| Veri | Konum | Koruma |
|---|---|---|
| Projeler, senaryolar, tahminler, önlemler, anlık görüntüler, denetim izi | Tarayıcı IndexedDB | AES-GCM-256, anahtar parolanızdan türetilir (PBKDF2-SHA-256, 600.000 yineleme, rastgele salt). Önceki sürümlerle oluşturulan depolar 250.000 yineleme kullanır ve açılmaya devam eder. |
| Yapay zekâ API anahtarları ve diliniz dâhil uygulama ayarları | Aynı şifreli depo (`AppSettings` kaydı) | Aynı şifreleme; asla localStorage'da veya düz metin olarak değil |
| Depo kayıt defteri (çalışma alanı adları, isteğe bağlı parola ipuçları, en son açılan depo) | localStorage | Şifreli değildir. **Hiçbir** parola ve **hiçbir** risk verisi içermez. Bu tarayıcı profilini kullanabilen herkes bir ipucunu okuyabilir; bu yüzden ipucuna asla parolanın kendisini yazmayın. |
| Tema, otomatik kilit dakikaları, eğitim ilerlemesi, "karşılama gösterildi" işareti, son yedeğin zamanı, tarayıcı içi asistan araçlarının anahtarı | localStorage | Gizli değildir |
| İsteğe bağlı kilit ekranı e-postası | localStorage | **Yalnızca** "kilit ekranında göster" seçeneğini etkinleştirirseniz yazılır; devre dışı bırakıldığında silinir |
| Seçilen yedek klasörü | Ayrı, küçük bir IndexedDB veritabanı | Şifreli değildir. Bir sonraki yedeğin aynı yere gitmesi için seçtiğiniz klasöre bir başvurudur. |
| Uygulamanın kendi dosyaları ve cihaz üstü yapay zekâ model dosyaları | Tarayıcı önbelleği | Gizli değildir. Risk verisi içermez. Uygulamanın çevrimdışı çalışmasını sağlar. |

Türetilen şifreleme anahtarı, yalnızca kasa açıkken ve yalnızca bellekte
bulunur. Kasanın kilitlenmesi (elle veya otomatik kilitle) anahtarı yok eder.
**Unutulan bir parola kurtarılamaz** — sıfırlama yoktur, kurtarma e-postası
yoktur, yardımcı olabilecek bir satıcı yoktur. Yedek dışa aktarın.

## Tüm ağ yolları, eksiksiz olarak

İki tür istek siz tıklamadan gerçekleşir ve hiçbiri çalışmanızla ilgili bir şey
taşımaz: uygulamanın kendi dosyalarının alınması ve (bazı tarayıcılarda) bir ağ
hatası raporu. Aşağıdaki diğer her şey yalnızca siz başlattığınızda
gerçekleşir.

### Uygulamayı açarken

- **Uygulamanın dosyaları.** Tarayıcınız uygulamayı siteden indirir, çevrimdışı
  çalışabilmesi için bir kopyasını saklar ve uygulamayı açtığınızda sitede daha
  yeni bir sürüm olup olmadığına bakar. Her web sitesinde olduğu gibi, sunucu
  yanıt verirken ağ adresinizi ve tarayıcı türünüzü görür.
- **Barındırılan sitenin kaydettikleri.** qcr-workbench.org Cloudflare üzerinde
  çalışır. Site çerez bırakmaz, analitik veya üçüncü taraf betiği yüklemez ve
  istek başına günlüğü kapalıdır; dolayısıyla ziyaretinize dair bir kayıt
  tutmaz. Cloudflare'in ağı yine de her isteği işler; her barındırıcı bunu
  yapmak zorundadır.
- **Ağ hatası raporları.** Tarayıcınız siteye ulaşamazsa Cloudflare'e otomatik
  bir rapor gönderebilir: sayfanın adresi ve hatanın türü. Bu, uygulamanın
  yaptığı bir şey değil, bir Cloudflare özelliğidir (Network Error Logging).
  Cloudflare, adresinizi saklamadığını ve raporları paylaşmadığını belirtir.

### Yapay zekâ çağrıları (isteğe bağlı)

Yapay zekâ, siz kurana kadar kapalıdır. Bir yapay zekâ eylemine tıkladığınızda
uygulama, seçtiğiniz tek sağlayıcıya tek bir istem gönderir. Kendi başına asla
başka bir sağlayıcıya geçmez.

İstem, senaryo metnini ve zaten hesaplanmış rakamları içerir: senaryonun adı,
açıklaması, varlığı, tehdidi ve etkisi; varsayımları; hesaplanmış sonuçlar
(beklenen kayıp, simülasyon istatistikleri, önlem ekonomisi); ve önlemlerinin
adları. Risk sahibinin adını, parolanızı, API anahtarlarınızı, denetim izinizi
veya başka senaryolardan herhangi bir şeyi asla içermez.

| Seçtiğiniz sağlayıcı | İstem nereye gider |
|---|---|
| Cihaz üstü: yerleşik WebLLM modeli veya Chrome yerleşik yapay zekâ | Hiçbir yere. Model tarayıcınızda çalışır. |
| Yerel Ollama | Girdiğiniz adrese; normalde kendi bilgisayarınız |
| Kendi anahtarınız: Anthropic, OpenAI, Google Gemini, Alibaba Qwen, Cerebras | Anahtarınızla kimliği doğrulanarak **doğrudan tarayıcınızdan o sağlayıcıya**. Bu sitenin sunucusu devreye girmez. |
| Cloudflare Workers AI (ücretsiz, anahtarsız; yalnızca barındırılan sitede) | Bu sitenin sunucusuna; sunucu onu Cloudflare'in yapay zekâ hizmetine iletir ve yanıtı geri verir |

**Ücretsiz Cloudflare seçeneği, bu sitenin sunucusundan geçen tek yapay zekâ
yoludur.** Yalnızca onu etkin sağlayıcı olarak seçtiğinizde kullanılır; asla
otomatik olarak kullanılmaz ve ilk kullanımdan önce uygulama sizden
aşağıdakileri onaylamanızı ister. Her istekte sunucu:

- istemi modele iletir (Meta'nın Llama 3.3 70B modeli, Cloudflare tarafından
  çalıştırılır) ve yanıtı geri verir;
- istemin veya yanıtın kopyasını tutmaz ve ikisini de bir günlüğe yazmaz;
- günlük istek sayacına bir ekler; bu sayaç bir tarih ve bir sayıdan ibarettir,
  kimin sorduğuna veya ne sorulduğuna dair hiçbir şey içermez;
- ağ adresinizi, art arda gelen istekleri sınırlamak için yaklaşık bir dakika
  süren bir sayımda kullanır. Adres saklanmaz.

Cloudflare, bu içeriği yapay zekâ modellerini eğitmek için kullanmadığını ve
istek karşılandıktan sonra istemleri veya yanıtları saklamadığını belirtir
(Workers AI gizlilik sayfasına bakın,
developers.cloudflare.com/workers-ai/platform/privacy). Bu seçenek için
Cloudflare ile kendinize ait bir sözleşmeniz yoktur; bu nedenle **onu gizli,
düzenlemeye tabi veya kişisel bilgiler için kullanmayın**. Bunun için cihaz
üstü bir seçeneği veya kendi sağlayıcınızı kullanın.

Siteyi işleten kişi bu seçeneği Avrupa Ekonomik Alanı, Birleşik Krallık ve
İsviçre'deki ziyaretçiler için kapatabilir. Kapalı olduğu yerde uygulama bunu
bildirir ve diğer tüm seçenekler çalışmaya devam eder.

### Cihaz üstü model indirmeleri (isteğe bağlı)

- **Yerleşik WebLLM modeli**: dosyaları Hugging Face ve GitHub'dan bir kez
  indirilir ve tarayıcı bunları önbelleğe alır.
- **Chrome yerleşik yapay zekâ**: Chrome kendi modelini Google'dan indirir.

Bunlar cihazınıza yapılan indirmelerdir. Senaryolarınızla ilgili hiçbir şey
gönderilmez.

### Bağladığınız yapay zekâ asistanları (isteğe bağlı)

Siz kurmadıkça ikisi de kullanılmaz; Yardım altındaki MCP kılavuzu nasıl
kurulacağını anlatır.

- **Uzak araçlar** (`/mcp`, yalnızca barındırılan sitede): bağladığınız bir
  asistan, ona verdiğiniz sayıları bu sitenin sunucusuna gönderir; sunucu
  hesaplar ve yanıtlar. Sunucu kasanızı okuyamaz, hiçbir şey saklamaz ve
  bunların hiçbirini günlüğe yazmaz. Çağıranın adresine aynı kısa süreli
  sınırlamayı uygular. Asistanın neyi sakladığı asistana bağlıdır.
- **Tarayıcı içi araçlar** (WebMCP, deneysel): kendi tarayıcınızın yapay zekâ
  ajanı aynı hesaplamaları sayfada çalıştırabilir, açık projedeki senaryoları
  listeleyebilir (ad, risk sahibi ve beklenen kayıp) ve adımlar arasında
  geçebilir. Uygulama bunu hiçbir yere göndermez, ancak ajan okuduklarını kendi
  yapay zekâ hizmetine iletebilir.

### Tıkladığınız bağlantılar

Yardım'da ve kilit ekranında sıradan bağlantılar vardır: FAIR Institute,
GitHub, Ko-fi, ORCID ve bir destek e-posta adresi. "Sorun bildir", kendi
e-posta programınızda açıklamanızı, uygulama sürümünü, dilinizi ve tarayıcı
türünüzü içeren bir taslak açar. Onu siz gönderirsiniz.

### Başka hiçbir şey

Uygulamanın kendine ait telemetrisi, analitiği, reklamı veya hata raporlaması
yoktur. Arayüz yazı tipleri (Inter, Source Serif 4) **uygulama paketinin içinde
gelir**; dolayısıyla sayfa Google Fonts'a veya başka bir üçüncü tarafa istek
yapmaz.

## Bu sitenin işlediği kişisel veriler

Risk verileriniz bu listede yoktur, çünkü site onları hiçbir zaman almaz. Site
yalnızca şunları işler:

- **Ağ adresiniz ve tarayıcı türünüz**, uygulamayı size ulaştırmak için. Site
  ikisini de saklamaz.
- **Ücretsiz yapay zekâyı veya uzak araçları kullandığınızda ağ adresiniz**,
  art arda gelen istekleri sınırlamak için. Yaklaşık bir dakika boyunca sayılır
  ve sonra bırakılır.
- **Ücretsiz Cloudflare seçeneği üzerinden gönderilen bir istemin metni**, bir
  yanıt döndürmek için. Saklanmaz.
- **Destek adresine göndermeyi seçtiğiniz bir e-posta**, size yanıt vermek
  için. Yalnızca yazışma gerektirdiği sürece saklanır.

AB ve Birleşik Krallık Genel Veri Koruma Tüzüğü (GDPR) uyarınca bunların
tümünün hukuki dayanağı, işletenin, istediğiniz bir hizmeti sunma ve onu
erişilebilir tutma konusundaki meşru menfaatidir (Madde 6(1)(f)).

Cloudflare, Inc. siteyi barındırır ve ücretsiz yapay zekâ modelini, veri işleme
ek sözleşmesi kapsamında veri işleyen olarak çalıştırır. Bu verileri başka hiç
kimse almaz. Hiçbiri satılmaz, reklam amacıyla paylaşılmaz veya profilinizi
çıkarmak için kullanılmaz; hakkınızda otomatik yollarla hiçbir karar verilmez.

İşleten ve Cloudflare, Amerika Birleşik Devletleri'ndedir. Cloudflare, AB–ABD
Veri Gizliliği Çerçevesi'ne dayanır; yedek olarak standart sözleşme maddeleri
geçerlidir.

## Haklarınız

GDPR uyarınca kişisel verilerinizin bir kopyasını isteyebilir, düzeltilmesini
veya silinmesini isteyebilir, kullanımının kısıtlanmasını isteyebilir ya da
kullanımına itiraz edebilirsiniz. Ayrıca yaşadığınız yerdeki veri koruma
kurumuna şikâyette bulunabilirsiniz. Site sizi tanımlayan hiçbir şey
saklamadığı için normalde verilecek, düzeltilecek veya silinecek bir şey
yoktur; ancak yukarıdaki adrese gönderilen her talep bir ay içinde yanıtlanır.

Uygulama 16 yaşından küçük çocuklara yönelik değildir ve kimsenin yaşını
sormaz.

## Kaliforniya

Site kişisel bilgileri satmaz ve reklam amacıyla paylaşmaz. Uygulama üzerinden
kişiyi tanımlayabilecek hiçbir bilgi toplamaz: ad yok, e-posta adresi yok,
hesap yok. Sizi zaman içinde veya başka sitelerde izlemez; bu nedenle bir "Do
Not Track" veya Global Privacy Control sinyali hiçbir şeyi değiştirmez:
kapatılacak bir şey yoktur. Başka hiçbir taraf bu site aracılığıyla
etkinliğiniz hakkında bilgi toplamaz.

## Yedekler ve dışa aktarmalar

Yedekler ve dışa aktarmalar, kendi cihazınızda seçtiğiniz yere yazılan
dosyalardır. Uygulama bunları hiçbir yere yüklemez.

- **Şifreli yedek** (önerilir): seçtiğiniz bir parolayla şifrelenmiş bir JSON
  dosyası (aynı PBKDF2 + AES-GCM şeması). Kayıtlı API anahtarları dâhil her
  şeyi içerir. Her yerde saklanması güvenlidir.
- **Şifresiz yedek** (isteğe bağlı, uyarılır): kayıtlı API anahtarları dâhil
  her şeyin düz metin JSON'u. Yalnızca unutulan bir parolaya karşı son çare
  bir güvence olarak sunulur. Bir parola dosyası gibi ele alın.
- **Rapor (.md), denetim günlüğü (.txt/.doc), senaryo CSV'si**: doğası gereği
  düz metindir — dışa aktarmanın amacı zaten budur. Bilinçli olarak paylaşın.

## Sizin sorumluluklarınız

- Güçlü bir parola seçin; güvenlik sınırının tamamı odur.
- Senaryolarınız düzenlemeye tabi, gizli veya kişisel bilgiler içeriyorsa,
  cihaz üstü yapay zekâyı kullanın ya da hiç yapay zekâ kullanmayın ve dışa
  aktarmaları buna göre ele alın. Bu tür içeriği ücretsiz Cloudflare seçeneği
  üzerinden göndermeyin.
- Ortak kullanılan makinelerde otomatik kilidi kullanın (Ayarlar → Güvenlik)
  ve başından ayrılırken kasayı kilitleyin.

## Bu bildirimdeki değişiklikler

Geçerli bildirim her zaman burada ve qcr-workbench.org/privacy adresinde
gösterilendir. Önem taşıyan bir biçimde değiştiğinde üstteki yürürlük tarihi
değişir ve değişiklik, projenin GitHub'daki herkese açık geçmişine kaydedilir.

Güvenlik mühendisliği ayrıntıları (CSP, kripto parametreleri, düzenleyici
çerçeve) için `SECURITY.md` dosyasına bakın.
