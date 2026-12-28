# Privacidade de Dados

> Tradução do original em inglês (`DATA-PRIVACY.md`); a versão em inglês é a autoritativa.

Data de vigência: 2026-12-27.

O QCR Workbench foi projetado para que **seus dados de risco não possam sair do
seu dispositivo sem uma ação sua**. Este documento é a declaração de
privacidade do site: o inventário completo de onde os dados residem e de todos
os caminhos que eles podem percorrer.

Ele descreve o aplicativo tal como está hospedado em qcr-workbench.org. Uma
cópia hospedada em outro lugar funciona da mesma forma no seu navegador, mas o
que o servidor dela registra depende de quem a hospeda.

## Quem é responsável

O QCR Workbench e o site qcr-workbench.org são operados por Scott Thomas
Stone, nos Estados Unidos. Para qualquer dúvida ou solicitação sobre
privacidade, escreva para support@qcr-workbench.org.

## Onde os dados residem

| Dados | Localização | Proteção |
|---|---|---|
| Projetos, cenários, estimativas, tratamentos, instantâneos, trilha de auditoria | IndexedDB do navegador | AES-GCM-256, chave derivada da sua senha (PBKDF2-SHA-256, 600.000 iterações, salt aleatório). Armazenamentos criados em versões anteriores usam 250.000 iterações e continuam abrindo. |
| Configurações do aplicativo, incluindo chaves de API de IA e o seu idioma | Mesmo armazenamento criptografado (registro `AppSettings`) | Mesma criptografia; nunca em localStorage nem em texto claro |
| Registro de armazenamentos (nomes de espaços de trabalho, dicas de senha opcionais, último armazenamento aberto) | localStorage | Não criptografado. **Não** contém senhas nem dados de risco. Qualquer pessoa que possa usar este perfil do navegador pode ler uma dica; por isso, nunca escreva nela a própria senha. |
| Tema, minutos de bloqueio automático, progresso do tutorial, indicador de "boas-vindas exibidas", horário do último backup, chave das ferramentas para assistente no navegador | localStorage | Não secreto |
| E-mail opcional da tela de bloqueio | localStorage | Gravado **apenas** se você ativar "mostrar na tela de bloqueio"; apagado ao desativar |
| Pasta de backup escolhida | Um pequeno banco de dados IndexedDB separado | Não criptografado. Uma referência à pasta que você escolheu, para que o próximo backup vá para o mesmo lugar. |
| Os arquivos do próprio aplicativo e os arquivos dos modelos de IA no dispositivo | Cache do navegador | Não secreto. Sem dados de risco. Permitem que o aplicativo funcione offline. |

A chave de criptografia derivada existe apenas na memória enquanto o cofre está
desbloqueado. Bloquear o cofre (manualmente ou via bloqueio automático) a
descarta. **Uma senha esquecida é irrecuperável** — não há redefinição, não há
e-mail de recuperação, não há fornecedor que possa ajudar. Exporte backups.

## Todos os caminhos de rede, exaustivamente

Dois tipos de requisição acontecem sem um clique, e nenhum deles carrega nada
sobre o seu trabalho: a busca dos arquivos do próprio aplicativo e (em alguns
navegadores) um relatório de erro de rede. Todo o resto abaixo só acontece
quando você inicia.

### Ao abrir o aplicativo

- **Os arquivos do aplicativo.** Seu navegador baixa o aplicativo do site,
  guarda uma cópia para que ele funcione offline e, quando você o abre,
  verifica no site se há uma versão mais recente. Como em qualquer site, o
  servidor vê o seu endereço de rede e o tipo de navegador enquanto responde.
- **O que o site hospedado registra.** qcr-workbench.org roda na Cloudflare. O
  site não define cookies, não carrega analytics nem scripts de terceiros, e
  tem o registro por requisição desativado; portanto, não guarda nenhum
  registro da sua visita. A rede da Cloudflare ainda trata cada requisição,
  como qualquer servidor precisa fazer.
- **Relatórios de erro de rede.** Se o seu navegador não conseguir alcançar o
  site, ele pode enviar à Cloudflare um relatório automático: o endereço da
  página e o tipo de falha. Esse é um recurso da Cloudflare (Network Error
  Logging), não algo que o aplicativo faz. A Cloudflare afirma que não armazena
  o seu endereço e não compartilha os relatórios.

### Chamadas de IA (opcional)

A IA fica desativada até você configurá-la. Quando você clica em uma ação de
IA, o aplicativo envia um único prompt ao único provedor que você escolheu. Ele
nunca troca para outro provedor por conta própria.

O prompt contém texto do cenário e valores já calculados: o nome, a descrição,
o ativo, a ameaça e o efeito do cenário; suas premissas; os resultados
calculados (perda esperada, estatísticas da simulação, economia dos
tratamentos); e os nomes dos seus tratamentos. Ele nunca contém o nome do
responsável pelo risco, a sua senha, as suas chaves de API, a sua trilha de
auditoria nem nada de outros cenários.

| Provedor que você escolheu | Para onde vai o prompt |
|---|---|
| No dispositivo: o modelo WebLLM integrado ou a IA integrada do Chrome | Para lugar nenhum. O modelo roda no seu navegador. |
| Ollama local | Para o endereço que você informou, normalmente o seu próprio computador |
| Sua própria chave: Anthropic, OpenAI, Google Gemini, Alibaba Qwen, Cerebras | **Diretamente do seu navegador para esse provedor**, autenticado com a sua chave. O servidor deste site não participa. |
| Cloudflare Workers AI (gratuito, sem chave; apenas no site hospedado) | Para o servidor deste site, que o repassa ao serviço de IA da Cloudflare e devolve a resposta |

**A opção gratuita da Cloudflare é o único caminho de IA que passa pelo
servidor deste site.** Ela só é usada quando você a seleciona como provedor
ativo, nunca automaticamente, e antes do primeiro uso o aplicativo pede que
você confirme o que segue. A cada requisição, o servidor:

- repassa o prompt ao modelo (Llama 3.3 70B da Meta, executado pela Cloudflare)
  e devolve a resposta;
- não guarda cópia do prompt nem da resposta e não grava nenhum dos dois em
  log;
- soma um a uma contagem diária de requisições, que é uma data e um número, sem
  nada sobre quem perguntou ou o que foi perguntado;
- usa o seu endereço de rede para uma contagem que dura cerca de um minuto, a
  fim de limitar rajadas. O endereço não é armazenado.

A Cloudflare afirma que não usa esse conteúdo para treinar modelos de IA e que
não mantém prompts nem respostas depois de atendida a requisição (veja a página
de privacidade do Workers AI,
developers.cloudflare.com/workers-ai/platform/privacy). Você não tem um acordo
próprio com a Cloudflare para esta opção; portanto, **não a use para
informações confidenciais, regulamentadas ou pessoais**. Para isso, use uma
opção no dispositivo ou o seu próprio provedor.

O operador do site pode desativar esta opção para visitantes do Espaço
Econômico Europeu, do Reino Unido e da Suíça. Onde ela está desativada, o
aplicativo avisa, e todas as outras opções continuam funcionando.

### Downloads de modelos no dispositivo (opcional)

- **Modelo WebLLM integrado**: seus arquivos são baixados uma única vez do
  Hugging Face e do GitHub, e o navegador os armazena em cache.
- **IA integrada do Chrome**: o Chrome baixa o seu próprio modelo do Google.

São downloads para o seu dispositivo. Nada sobre os seus cenários é enviado.

### Assistentes de IA que você conecta (opcional)

Nenhum dos dois é usado a menos que você o configure; o guia do MCP, em Ajuda,
explica como.

- **Ferramentas remotas** (`/mcp`, apenas no site hospedado): um assistente que
  você conecta envia os números que você lhe dá ao servidor deste site, que
  calcula e responde. O servidor não consegue ler o seu cofre, não armazena
  nada e não registra nada disso em log. Ele aplica ao endereço de quem chama o
  mesmo limite de rajadas de curta duração. O que o assistente guarda depende
  do assistente.
- **Ferramentas no navegador** (WebMCP, experimental): o agente de IA do seu
  próprio navegador pode executar os mesmos cálculos na página, listar os
  cenários do projeto aberto (nome, responsável e perda esperada) e navegar
  entre as etapas. O aplicativo não envia isso a lugar nenhum, mas o agente
  pode repassar o que lê ao seu próprio serviço de IA.

### Links em que você clica

A Ajuda e a tela de bloqueio têm links comuns: o FAIR Institute, o GitHub, o
Ko-fi, o ORCID e um endereço de e-mail de suporte. "Relatar um problema" abre
um rascunho no seu próprio programa de e-mail com a sua descrição, a versão do
aplicativo, o seu idioma e o tipo de navegador. Quem envia é você.

### Nada mais

O aplicativo não tem telemetria, analytics, publicidade nem relatórios de erro
próprios. As fontes da interface (Inter, Source Serif 4) são **hospedadas no
próprio pacote**; portanto, a página não faz nenhuma requisição ao Google Fonts
nem a qualquer outro terceiro.

## Os dados pessoais que este site trata

Seus dados de risco não estão nesta lista, porque o site nunca os recebe. O
site trata apenas isto:

- **Seu endereço de rede e o tipo de navegador**, para entregar o aplicativo. O
  site não guarda nenhum dos dois.
- **Seu endereço de rede, quando você usa a IA gratuita ou as ferramentas
  remotas**, para limitar rajadas. Ele é contado por cerca de um minuto e
  depois descartado.
- **O texto de um prompt enviado pela opção gratuita da Cloudflare**, para
  devolver uma resposta. Ele não é guardado.
- **Um e-mail que você decida enviar ao endereço de suporte**, para responder a
  você. Ele é guardado apenas enquanto a conversa precisar.

Segundo o Regulamento Geral sobre a Proteção de Dados (RGPD) da UE e do Reino
Unido, a base legal de tudo isso é o interesse legítimo do operador em prestar
um serviço que você pediu e mantê-lo disponível (artigo 6(1)(f)).

A Cloudflare, Inc. hospeda o site e executa o modelo da IA gratuita, como
subcontratante, nos termos do seu aditivo de tratamento de dados. Ninguém mais
recebe esses dados. Nenhum deles é vendido, compartilhado para publicidade ou
usado para traçar o seu perfil, e nenhuma decisão sobre você é tomada por meios
automatizados.

O operador do site e a Cloudflare estão nos Estados Unidos. A Cloudflare se
apoia no Quadro de Privacidade de Dados UE–EUA, com as cláusulas contratuais
padrão como alternativa.

## Seus direitos

Segundo o RGPD, você pode pedir uma cópia dos seus dados pessoais, pedir que
sejam corrigidos ou apagados, pedir que o uso deles seja limitado ou se opor a
esse uso. Você também pode apresentar uma reclamação à autoridade de proteção
de dados do lugar onde mora. Como o site não guarda nada que identifique você,
normalmente não há nada a entregar, corrigir ou apagar, mas toda solicitação
enviada ao endereço acima recebe resposta no prazo de um mês.

O aplicativo não se destina a menores de 16 anos e não pergunta a idade de
ninguém.

## Califórnia

O site não vende informações pessoais nem as compartilha para publicidade. Pelo
aplicativo, ele não coleta informações de identificação pessoal: nem nomes, nem
endereços de e-mail, nem contas. Ele não rastreia você ao longo do tempo nem em
outros sites; por isso, um sinal "Do Not Track" ou Global Privacy Control não
muda nada: não há nada a desativar. Nenhum terceiro coleta informações sobre a
sua atividade por meio deste site.

## Backups e exportações

Backups e exportações são arquivos gravados onde você escolher, no seu próprio
dispositivo. O aplicativo não os envia a lugar nenhum.

- **Backup criptografado** (recomendado): um arquivo JSON criptografado com uma
  senha que você escolhe (mesmo esquema PBKDF2 + AES-GCM). Contém tudo,
  inclusive as chaves de API salvas. Seguro para armazenar em qualquer lugar.
- **Backup não criptografado** (opcional, com aviso): JSON em texto claro de
  tudo, incluindo as chaves de API salvas. Oferecido apenas como salvaguarda de
  último recurso contra uma senha esquecida. Trate-o como um arquivo de senhas.
- **Relatório (.md), registro de auditoria (.txt/.doc), CSV de cenários**: em
  texto claro por natureza — esse é o propósito da exportação. Compartilhe
  deliberadamente.

## Suas responsabilidades

- Escolha uma senha forte; ela é toda a fronteira de segurança.
- Se seus cenários contêm informações regulamentadas, confidenciais ou
  pessoais, use IA no dispositivo ou nenhuma IA, e trate as exportações de
  acordo. Não envie esse tipo de conteúdo pela opção gratuita da Cloudflare.
- Em máquinas compartilhadas, use o bloqueio automático (Configurações →
  Segurança) e bloqueie o cofre ao se afastar.

## Alterações nesta declaração

A declaração vigente é sempre a que aparece aqui e em
qcr-workbench.org/privacy. Quando ela muda de uma forma que importa, a data de
vigência no topo muda, e a alteração fica registrada no histórico público do
projeto no GitHub.

Para os detalhes de engenharia de segurança (CSP, parâmetros criptográficos,
enquadramento regulatório), consulte `SECURITY.md`.
