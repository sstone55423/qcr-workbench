# Governança de IA

> Tradução do original em inglês (`AI-GOVERNANCE.md`); a versão em inglês é a autoritativa.

O QCR Workbench pode, opcionalmente, usar modelos de IA. Sob o enquadramento do
NIST AI RMF, da ISO/IEC 42001 e do EU AI Act, esta aplicação é um
**implantador** (deployer) de modelos de uso geral de terceiros, não um
provedor: ela não distribui nenhum modelo e não treina nada, e é o usuário quem
escolhe todo modelo utilizado. Na maioria dos provedores, o usuário também
fornece as credenciais. A única exceção é a opção gratuita do site hospedado,
em que o operador do site disponibiliza um modelo de terceiros sem chave
(princípio 5).

## Princípios (aplicados no código, não apenas em política)

1. **A IA nunca faz os cálculos.** Todo resultado quantitativo — decomposição
   FAIR, perda esperada, estatísticas de Monte Carlo, economia dos
   tratamentos — é calculado de forma determinística em `src/lib/qcr/`. Os
   prompts de IA *incorporam* os valores já calculados
   (`src/lib/qcr/aiFeatures.js`) e instruem o modelo a não inventar nem
   recalcular números. Uma indisponibilidade da IA não muda nada na análise.
2. **Humano no circuito para tudo que entra no modelo.** As premissas de escopo
   sugeridas pela IA ficam em estágio de revisão na interface e só entram no
   cenário quando o usuário aceita cada uma individualmente. A narrativa de IA
   é um rascunho rotulado anexado ao relatório; ela nunca modifica estimativas,
   resultados ou o escopo do cenário.
3. **Transparência e proveniência** (padrão do Art. 50 do EU AI Act). Toda
   saída de IA é exibida com um banner explícito de divulgação de IA; o
   provedor, o modelo e o carimbo de data/hora são registrados na narrativa
   armazenada, mostrados na interface, gravados no registro de auditoria e
   incluídos no bloco de divulgação do relatório baixado.
4. **Detecção de obsolescência.** A narrativa armazena um hash das entradas a
   partir das quais foi redigida; se o modelo ou as premissas mudarem depois, a
   interface marca a narrativa como desatualizada até que seja redigida
   novamente (e edições nas estimativas FAIR a apagam por completo).
5. **Privacidade por arquitetura.** Com a chave do próprio usuário, as chamadas
   de IA vão diretamente do navegador para o provedor escolhido pelo usuário —
   sem proxy, sem intermediário, sem camada de registro. As opções totalmente
   locais (WebLLM sobre WebGPU, IA integrada do Chrome, Ollama local) são de
   primeira classe e mantêm todo o conteúdo no dispositivo. No site hospedado
   existe uma exceção, que precisa ser escolhida expressamente: a opção
   gratuita e sem chave Cloudflare Workers AI envia o prompt à Cloudflare
   passando pelo servidor do próprio site. Esse servidor não guarda cópia do
   prompt nem da resposta e não registra nenhum dos dois em log. O aplicativo
   pede que o usuário confirme isso antes do primeiro uso da opção, e o
   operador do site pode desativá-la para visitantes da Europa. Nenhum prompt,
   para nenhum provedor, leva o nome do responsável pelo risco. Consulte
   `DATA-PRIVACY.md`.
6. **Sem redirecionamento silencioso.** O provedor que o usuário escolhe é
   usado, ou a chamada falha; o aplicativo nunca recorre a outro, de modo que
   um prompt não pode ir para um lugar que o usuário não escolheu. Em "Auto", o
   aplicativo usa o primeiro provedor que o usuário configurou e nunca escolhe
   a opção gratuita da Cloudflare.
7. **Auditabilidade.** Cada geração de IA grava um `AuditEvent` (categoria
   `ai`) indicando o provedor, para que um revisor possa reconstruir o que foi
   assistido por IA.

## Para que a IA é usada

| Funcionalidade | Entrada enviada | Tratamento da saída |
|---|---|---|
| Rascunho de narrativa executiva | Texto de escopo do cenário + valores calculados | Armazenado com proveniência + hash das entradas; exibido com divulgação; anexado à exportação do relatório sob um título de divulgação explícito |
| Sugestões de premissas | Texto de escopo do cenário + premissas existentes + cenários de exemplo semelhantes recuperados (conteúdo de referência incluído no aplicativo) | Em estágio de revisão; cada sugestão requer aceitação explícita do usuário |
| Sugestões de tratamentos | Texto de escopo do cenário + valores de linha de base calculados + nomes de tratamentos existentes + entradas recuperadas do catálogo de controles (conteúdo de referência incluído no aplicativo) | Em estágio de revisão; aceitar uma sugestão a abre pré-preenchida no formulário de tratamento para o analista revisar, ajustar e salvar explicitamente (com registro de auditoria); a economia do tratamento é sempre recalculada de forma determinística a partir do que é salvo |
| Teste de conexão (Configurações) | Uma frase de teste fixa; nenhum conteúdo do cenário | Mostra se o provedor respondeu; nada é salvo |

Os prompts de sugestão são fundamentados pela recuperação de conteúdo de
referência **incluído no aplicativo** (cenários de exemplo e um catálogo de
controles curado, com faixas típicas de eficácia — heurísticas de planejamento,
não medições). A recuperação é uma correspondência lexical determinística feita
no navegador: nenhum serviço externo de conhecimento é chamado, nada a mais sai
do dispositivo, e o texto recuperado chega ao modelo apenas dentro do mesmo
prompt iniciado pelo usuário. Essa fundamentação não muda as regras acima — os
números propostos continuam sendo rascunhos até que uma pessoa os revise e
salve.

## Para que a IA **não** é usada

- Estimar ou modificar os cinco fatores FAIR
- Qualquer cálculo, simulação ou comparação
- Nada automático ou agendado — toda chamada de IA é um clique do usuário

## Assistentes de IA que usam o Workbench (MCP)

O Workbench também oferece seus cálculos como ferramentas que um assistente de
IA externo pode chamar: um servidor MCP remoto no site hospedado e ferramentas
WebMCP experimentais no navegador. É o princípio 1 visto pelo outro lado. O
assistente fornece as entradas e recebe valores calculados pelas mesmas funções
determinísticas que o aplicativo usa; assim, ele nunca precisa estimar um
número por conta própria.

- As ferramentas remotas são cálculos puros. Elas não podem ler nem alterar
  nada do que o usuário tem armazenado.
- As ferramentas no navegador também podem listar os cenários do projeto aberto
  e navegar entre as etapas. Elas não podem alterar uma estimativa nem salvar
  nada.
- Nenhuma das duas é usada a menos que o usuário conecte um assistente ou ative
  as ferramentas no navegador.

## Riscos residuais que o usuário aceita

- **Erro do modelo**: as narrativas podem caracterizar mal os resultados
  calculados; o banner de divulgação avisa isso, e os números nas tabelas do
  relatório permanecem autoritativos. O mesmo vale para o que um assistente
  conectado diz sobre os valores que as ferramentas devolvem.
- **Exposição ao provedor**: usar um provedor de nuvem envia o texto do cenário
  a esse provedor, sob o acordo do próprio usuário com ele. A opção gratuita da
  Cloudflare não conta com um acordo assim: o texto passa pelo servidor do site
  hospedado até a Cloudflare, sob a conta do operador do site. Conteúdo
  regulamentado, confidencial ou pessoal deve usar as opções no dispositivo.
- **Serviço gratuito compartilhado**: a opção gratuita tem uma cota diária
  compartilhada por todos os visitantes e pode estar ocupada ou esgotada.
  Nenhuma parte da análise depende dela.
