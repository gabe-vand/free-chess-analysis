# Store listing v3: everything you paste into the stores

This file assumes everything in REPO_SUGGESTIONS.md is built: the new name, welcome page, sample game, rating prompt, uninstall survey, calmer Support button, Lichess support, 7 languages and the Firefox build.

Every claim below must match the build you upload. RELEASE_FLOW.md, step 4, has the checks.

---

## Part 1. Text that comes from the package (`_locales/*/messages.json`)

Once the extension is localized, the store reads the **name** and **summary** from the package, not from the console. The `appName` and `appDesc` messages in each `_locales/<lang>/messages.json` must hold the text below. Each summary is 132 characters or fewer.

| Locale | appName | appDesc (summary) |
|---|---|---|
| en | Free Chess Review: Unlimited Stockfish Game Review | Unlimited free game reviews for chess.com and Lichess. Stockfish 19 runs in your browser: accuracy, game rating, every move rated. |
| es | Free Chess Review: análisis ilimitado con Stockfish | Análisis ilimitados y gratis de partidas de chess.com y Lichess. Stockfish 19 en tu navegador: precisión, Elo de partida y jugadas. |
| pt_BR | Free Chess Review: análise ilimitada com Stockfish | Análises grátis e ilimitadas das suas partidas no chess.com e Lichess. Stockfish 19 no navegador: precisão, rating e cada lance. |
| de | Free Chess Review: unbegrenzte Stockfish-Analyse | Unbegrenzte, kostenlose Partieanalysen für chess.com und Lichess. Stockfish 19 im Browser: Genauigkeit, Partie-Elo, jeder Zug. |
| fr | Free Chess Review : analyse illimitée avec Stockfish | Analyses de parties illimitées et gratuites sur chess.com et Lichess. Stockfish 19 dans le navigateur : précision, Elo, chaque coup. |
| ru | Free Chess Review: безлимитный анализ Stockfish | Бесплатный безлимитный разбор партий на chess.com и Lichess. Stockfish 19 в браузере: точность, рейтинг партии, оценка каждого хода. |
| hi | Free Chess Review: असीमित Stockfish गेम रिव्यू | chess.com और Lichess गेम्स का मुफ़्त, असीमित रिव्यू। Stockfish 19 आपके ब्राउज़र में: सटीकता, गेम रेटिंग और हर चाल का विश्लेषण। |

I wrote the translations, and they haven't been checked by native speakers. Before you publish, have a native speaker read at least the Spanish and Portuguese, which are likely to be your largest audiences.

---

## Part 2. Chrome Web Store console: Store listing tab

**Category:** Games. If it isn't offered, use Education.
**Language:** English is the default. The other six languages appear in the console's language selector after the package is uploaded.

### Description: English (default)

Review every chess.com and Lichess game you play. It's free, unlimited and needs no account.

Free Chess Review adds a ★ Free Review button to every finished game on chess.com and Lichess. Stockfish 19 runs on your own computer, so there is no daily limit, no membership and nothing gets uploaded.

⭐ A FULL GAME REVIEW
• Every move classified: Brilliant, Great, Best, Excellent, Good, Book, Inaccuracy, Mistake, Miss and Blunder
• Accuracy for both players, calibrated to read like chess.com's numbers
• Game rating, which shows the level each player actually played at in this game
• Separate opening, middlegame and endgame ratings
• Plain-language explanations of key moves

📈 SEE WHAT HAPPENED
• Eval bar, a clickable evaluation graph, engine lines and best-move arrows
• Key moments: jump straight to the turning points
• Show best move: put the engine's choice on the board in place of yours, then play the best line out move by move

🧠 GET BETTER
• Learn from your mistakes: replay your misses, mistakes and blunders and find the better move, with hints
• Explore freely: drag pieces to try your own ideas while the engine analyses them live
• Draw arrows and highlights with right-click

⚡ FAST AND FAMILIAR
• A quick review is ready in seconds and keeps refining to full depth in the background
• Reviews start as soon as a game ends, so they are usually ready by the time you click
• On chess.com, the review board uses your board and piece theme
• 3,400+ named openings and an opening book of 11,000+ master positions
• Paste a PGN, or type a username to pick from their recent games
• Available in English, Español, Português, Deutsch, Français, Русский and हिन्दी

HOW TO USE IT
1. Finish a game on chess.com or Lichess (or open any finished game)
2. Click ★ Free Review
3. Step through the review with the arrow keys

New to it? The welcome page lets you try a full review of Morphy's famous Opera Game before you play.

🛡️ FAIR PLAY
The button only appears once a game is over. Games in progress are never analysed.

🔒 PRIVACY
All analysis runs on your computer. Nothing is collected or uploaded.

Free and open source (GPLv3): github.com/gabe-vand/free-chess-analysis
Not affiliated with Chess.com or Lichess.

### Description: Español (es)

Analiza cada partida que juegas en chess.com y Lichess. Gratis, sin límites y sin crear cuenta.

Free Chess Review añade un botón ★ Free Review a cada partida terminada en chess.com y Lichess. Stockfish 19 se ejecuta en tu propio ordenador: sin límite diario, sin suscripción y sin subir nada.

⭐ ANÁLISIS COMPLETO DE LA PARTIDA
• Cada jugada clasificada: Brillante, Genial, Mejor, Excelente, Buena, Teoría, Imprecisión, Error, Oportunidad perdida y Error grave
• Precisión de ambos jugadores, calibrada para parecerse a la de chess.com
• Elo de la partida: el nivel al que jugó realmente cada jugador
• Valoraciones separadas de apertura, medio juego y final
• Explicaciones claras de las jugadas clave

📈 ENTIENDE LO QUE PASÓ
• Barra de evaluación, gráfico de evaluación clicable, líneas del motor y flechas de mejor jugada
• Momentos clave: salta directamente a los puntos de inflexión
• Mostrar mejor jugada: coloca la elección del motor en lugar de la tuya y reproduce la mejor línea jugada a jugada

🧠 MEJORA
• Aprende de tus errores: repite tus errores e imprecisiones y encuentra la mejor jugada, con pistas
• Explora libremente: mueve las piezas y el motor analiza tus ideas en directo
• Dibuja flechas y marcas con clic derecho

⚡ RÁPIDO Y FAMILIAR
• Un análisis rápido en segundos que se afina en segundo plano hasta la profundidad completa
• El análisis empieza al terminar la partida, así que suele estar listo cuando haces clic
• En chess.com, el tablero usa tu tema de tablero y piezas
• Más de 3.400 aperturas con nombre y un libro de más de 11.000 posiciones de maestros
• Pega un PGN o escribe un nombre de usuario para elegir entre sus partidas recientes

CÓMO SE USA
1. Termina una partida en chess.com o Lichess (o abre cualquier partida terminada)
2. Haz clic en ★ Free Review
3. Recorre el análisis con las flechas del teclado

¿Eres nuevo? En la página de bienvenida puedes probar un análisis completo de la famosa Partida de la Ópera de Morphy.

🛡️ JUEGO LIMPIO
El botón solo aparece cuando la partida ha terminado. Las partidas en curso nunca se analizan.

🔒 PRIVACIDAD
Todo el análisis se hace en tu ordenador. No se recoge ni se sube nada.

Gratis y de código abierto (GPLv3): github.com/gabe-vand/free-chess-analysis
Sin afiliación con Chess.com ni Lichess.

### Description: Português (pt_BR)

Analise cada partida que você joga no chess.com e no Lichess. Grátis, ilimitado e sem precisar de conta.

O Free Chess Review adiciona um botão ★ Free Review a cada partida encerrada no chess.com e no Lichess. O Stockfish 19 roda no seu próprio computador: sem limite diário, sem assinatura e nada é enviado.

⭐ ANÁLISE COMPLETA DA PARTIDA
• Cada lance classificado: Brilhante, Ótimo, Melhor, Excelente, Bom, Teoria, Imprecisão, Erro, Chance perdida e Capivarada
• Precisão dos dois jogadores, calibrada para ficar parecida com a do chess.com
• Rating da partida: o nível em que cada jogador realmente jogou
• Notas separadas para abertura, meio-jogo e final
• Explicações claras dos lances importantes

📈 ENTENDA O QUE ACONTECEU
• Barra de avaliação, gráfico de avaliação clicável, linhas do motor e setas de melhor lance
• Momentos-chave: vá direto aos pontos de virada
• Mostrar melhor lance: coloca a escolha do motor no lugar da sua e reproduz a melhor linha lance a lance

🧠 EVOLUA
• Aprenda com seus erros: refaça seus erros e imprecisões e encontre o lance melhor, com dicas
• Explore à vontade: mova as peças e o motor analisa suas ideias ao vivo
• Desenhe setas e marcações com o botão direito

⚡ RÁPIDO E FAMILIAR
• Uma análise rápida em segundos, refinada em segundo plano até a profundidade total
• A análise começa assim que a partida termina, então costuma estar pronta quando você clica
• No chess.com, o tabuleiro usa o seu tema de tabuleiro e peças
• Mais de 3.400 aberturas com nome e um livro com mais de 11.000 posições de mestres
• Cole um PGN ou digite um nome de usuário para escolher entre as partidas recentes

COMO USAR
1. Termine uma partida no chess.com ou no Lichess (ou abra qualquer partida encerrada)
2. Clique em ★ Free Review
3. Navegue pela análise com as setas do teclado

Primeira vez? Na página de boas-vindas você pode testar uma análise completa da famosa Partida da Ópera, de Morphy.

🛡️ JOGO LIMPO
O botão só aparece quando a partida termina. Partidas em andamento nunca são analisadas.

🔒 PRIVACIDADE
Toda a análise acontece no seu computador. Nada é coletado ou enviado.

Grátis e de código aberto (GPLv3): github.com/gabe-vand/free-chess-analysis
Sem afiliação com o Chess.com ou o Lichess.

### Description: Deutsch (de)

Analysiere jede Partie, die du auf chess.com und Lichess spielst – kostenlos, unbegrenzt und ohne Konto.

Free Chess Review fügt jeder beendeten Partie auf chess.com und Lichess einen ★ Free Review-Button hinzu. Stockfish 19 läuft auf deinem eigenen Computer: kein Tageslimit, kein Abo, und nichts wird hochgeladen.

⭐ VOLLSTÄNDIGE PARTIEANALYSE
• Jeder Zug bewertet: Brillant, Großartig, Bester, Exzellent, Gut, Theorie, Ungenauigkeit, Fehler, Verpasst und Patzer
• Genauigkeit für beide Spieler, so kalibriert, dass sie sich wie die Werte von chess.com liest
• Partie-Elo: das Niveau, auf dem jeder Spieler in dieser Partie tatsächlich gespielt hat
• Eigene Bewertungen für Eröffnung, Mittelspiel und Endspiel
• Verständliche Erklärungen der wichtigsten Züge

📈 SIEH, WAS PASSIERT IST
• Bewertungsbalken, klickbarer Bewertungsgraph, Engine-Varianten und Pfeile für den besten Zug
• Schlüsselmomente: spring direkt zu den Wendepunkten
• Besten Zug zeigen: setzt die Wahl der Engine anstelle deines Zuges aufs Brett und spielt die beste Variante Zug für Zug ab

🧠 WERDE BESSER
• Aus Fehlern lernen: spiele deine Fehler und Ungenauigkeiten nach und finde den besseren Zug, mit Hinweisen
• Frei erkunden: ziehe Figuren und die Engine analysiert deine Ideen live
• Pfeile und Markierungen per Rechtsklick

⚡ SCHNELL UND VERTRAUT
• Eine schnelle Analyse in Sekunden, die im Hintergrund bis zur vollen Tiefe verfeinert wird
• Die Analyse startet, sobald die Partie endet, und ist meist fertig, wenn du klickst
• Auf chess.com übernimmt das Brett dein Brett- und Figurendesign
• Über 3.400 benannte Eröffnungen und ein Eröffnungsbuch mit über 11.000 Meisterstellungen
• PGN einfügen oder einen Benutzernamen eingeben und aus den letzten Partien wählen

SO GEHT'S
1. Beende eine Partie auf chess.com oder Lichess (oder öffne eine beliebige beendete Partie)
2. Klicke auf ★ Free Review
3. Gehe die Analyse mit den Pfeiltasten durch

Neu hier? Auf der Willkommensseite kannst du eine vollständige Analyse von Morphys berühmter Opernpartie ausprobieren.

🛡️ FAIR PLAY
Der Button erscheint erst, wenn die Partie vorbei ist. Laufende Partien werden nie analysiert.

🔒 DATENSCHUTZ
Die gesamte Analyse läuft auf deinem Computer. Es wird nichts gesammelt oder hochgeladen.

Kostenlos und Open Source (GPLv3): github.com/gabe-vand/free-chess-analysis
Nicht mit Chess.com oder Lichess verbunden.

### Description: Français (fr)

Analysez chaque partie que vous jouez sur chess.com et Lichess. Gratuit, illimité et sans compte.

Free Chess Review ajoute un bouton ★ Free Review à chaque partie terminée sur chess.com et Lichess. Stockfish 19 tourne sur votre propre ordinateur : pas de limite quotidienne, pas d'abonnement, et rien n'est envoyé.

⭐ UNE ANALYSE COMPLÈTE
• Chaque coup classé : Brillant, Excellent coup, Meilleur, Excellent, Bon, Théorie, Imprécision, Erreur, Occasion manquée et Gaffe
• Précision des deux joueurs, calibrée pour ressembler aux chiffres de chess.com
• Elo de la partie : le niveau auquel chaque joueur a réellement joué
• Notes séparées pour l'ouverture, le milieu de partie et la finale
• Explications claires des coups importants

📈 COMPRENEZ CE QUI S'EST PASSÉ
• Barre d'évaluation, graphique d'évaluation cliquable, lignes du moteur et flèches du meilleur coup
• Moments clés : allez directement aux tournants de la partie
• Afficher le meilleur coup : place le choix du moteur à la place du vôtre, puis joue la meilleure ligne coup par coup

🧠 PROGRESSEZ
• Apprenez de vos erreurs : rejouez vos erreurs et imprécisions et trouvez le meilleur coup, avec des indices
• Explorez librement : déplacez les pièces et le moteur analyse vos idées en direct
• Dessinez des flèches et des surlignages avec le clic droit

⚡ RAPIDE ET FAMILIER
• Une analyse rapide en quelques secondes, affinée en arrière-plan jusqu'à la profondeur complète
• L'analyse démarre dès la fin de la partie, elle est donc souvent prête quand vous cliquez
• Sur chess.com, l'échiquier reprend votre thème d'échiquier et de pièces
• Plus de 3 400 ouvertures nommées et un livre de plus de 11 000 positions de maîtres
• Collez un PGN ou saisissez un nom d'utilisateur pour choisir parmi ses parties récentes

UTILISATION
1. Terminez une partie sur chess.com ou Lichess (ou ouvrez n'importe quelle partie terminée)
2. Cliquez sur ★ Free Review
3. Parcourez l'analyse avec les flèches du clavier

Nouveau ? La page d'accueil vous permet d'essayer une analyse complète de la célèbre partie de l'Opéra de Morphy.

🛡️ FAIR-PLAY
Le bouton n'apparaît qu'une fois la partie terminée. Les parties en cours ne sont jamais analysées.

🔒 CONFIDENTIALITÉ
Toute l'analyse se fait sur votre ordinateur. Rien n'est collecté ni envoyé.

Gratuit et open source (GPLv3) : github.com/gabe-vand/free-chess-analysis
Non affilié à Chess.com ni à Lichess.

### Description: Русский (ru)

Разбирайте каждую партию, сыгранную на chess.com и Lichess. Бесплатно, без ограничений и без регистрации.

Free Chess Review добавляет кнопку ★ Free Review к каждой завершённой партии на chess.com и Lichess. Stockfish 19 работает на вашем компьютере: никаких дневных лимитов, подписок и загрузки данных.

⭐ ПОЛНЫЙ РАЗБОР ПАРТИИ
• Оценка каждого хода: блестящий, отличный, лучший, превосходный, хороший, теория, неточность, ошибка, упущение и зевок
• Точность обоих игроков, откалиброванная под показатели chess.com
• Рейтинг партии: уровень, на котором каждый игрок на самом деле сыграл
• Отдельные оценки дебюта, миттельшпиля и эндшпиля
• Понятные объяснения ключевых ходов

📈 ЧТО ПРОИЗОШЛО
• Шкала оценки, кликабельный график, варианты движка и стрелки лучшего хода
• Ключевые моменты: переходите сразу к переломным точкам
• Показать лучший ход: ставит выбор движка на место вашего хода и проигрывает лучший вариант ход за ходом

🧠 СТАНОВИТЕСЬ СИЛЬНЕЕ
• Работа над ошибками: переиграйте свои ошибки и неточности и найдите лучший ход, с подсказками
• Свободный анализ: двигайте фигуры, а движок анализирует ваши идеи в реальном времени
• Стрелки и выделения правой кнопкой мыши

⚡ БЫСТРО И ПРИВЫЧНО
• Быстрый разбор за секунды, который уточняется в фоне до полной глубины
• Разбор начинается сразу после окончания партии и обычно готов к моменту клика
• На chess.com доска использует вашу тему доски и фигур
• Более 3 400 дебютов с названиями и книга из 11 000+ позиций мастеров
• Вставьте PGN или введите имя пользователя, чтобы выбрать из его последних партий

КАК ПОЛЬЗОВАТЬСЯ
1. Завершите партию на chess.com или Lichess (или откройте любую завершённую партию)
2. Нажмите ★ Free Review
3. Листайте разбор стрелками на клавиатуре

Впервые здесь? На приветственной странице можно попробовать полный разбор знаменитой «Оперной партии» Морфи.

🛡️ ЧЕСТНАЯ ИГРА
Кнопка появляется только после окончания партии. Текущие партии никогда не анализируются.

🔒 КОНФИДЕНЦИАЛЬНОСТЬ
Весь анализ выполняется на вашем компьютере. Ничего не собирается и не загружается.

Бесплатно и с открытым исходным кодом (GPLv3): github.com/gabe-vand/free-chess-analysis
Не связано с Chess.com или Lichess.

### Description: हिन्दी (hi)

chess.com और Lichess पर खेले गए हर गेम का रिव्यू करें। मुफ़्त, असीमित और बिना अकाउंट के।

Free Chess Review, chess.com और Lichess के हर खत्म हुए गेम पर ★ Free Review बटन जोड़ता है। Stockfish 19 आपके अपने कंप्यूटर पर चलता है: कोई दैनिक सीमा नहीं, कोई सदस्यता नहीं, और कुछ भी अपलोड नहीं होता।

⭐ पूरा गेम रिव्यू
• हर चाल का वर्गीकरण: Brilliant, Great, Best, Excellent, Good, Book, Inaccuracy, Mistake, Miss और Blunder
• दोनों खिलाड़ियों की सटीकता (accuracy), chess.com जैसी पढ़ने के लिए कैलिब्रेट की गई
• गेम रेटिंग: इस गेम में हर खिलाड़ी ने असल में किस स्तर पर खेला
• ओपनिंग, मिडिलगेम और एंडगेम की अलग रेटिंग
• मुख्य चालों की आसान भाषा में व्याख्या

📈 देखें क्या हुआ
• इवैल बार, क्लिक करने योग्य इवैल्यूएशन ग्राफ़, इंजन लाइनें और बेस्ट-मूव तीर
• मुख्य पल: सीधे गेम के निर्णायक मोड़ों पर जाएँ
• बेस्ट मूव दिखाएँ: आपकी चाल की जगह इंजन की चाल बोर्ड पर रखता है, फिर बेस्ट लाइन चाल-दर-चाल चलाता है

🧠 बेहतर बनें
• अपनी गलतियों से सीखें: अपनी गलतियों को दोबारा खेलें और बेहतर चाल खोजें, संकेतों के साथ
• खुलकर एक्सप्लोर करें: मोहरे चलाएँ और इंजन आपके आइडिया का लाइव विश्लेषण करता है
• राइट-क्लिक से तीर और हाइलाइट बनाएँ

⚡ तेज़ और जाना-पहचाना
• कुछ ही सेकंड में तेज़ रिव्यू, जो बैकग्राउंड में पूरी गहराई तक बेहतर होता रहता है
• गेम खत्म होते ही रिव्यू शुरू हो जाता है, इसलिए क्लिक करने तक आमतौर पर तैयार रहता है
• chess.com पर, बोर्ड आपकी बोर्ड और मोहरों की थीम इस्तेमाल करता है
• 3,400+ नाम वाली ओपनिंग्स और 11,000+ मास्टर पोज़िशन्स की ओपनिंग बुक
• PGN पेस्ट करें, या यूज़रनेम लिखकर उसके हाल के गेम्स में से चुनें

कैसे इस्तेमाल करें
1. chess.com या Lichess पर गेम खत्म करें (या कोई भी खत्म हुआ गेम खोलें)
2. ★ Free Review पर क्लिक करें
3. कीबोर्ड के ऐरो कीज़ से रिव्यू देखें

नए हैं? वेलकम पेज पर आप Morphy के मशहूर Opera Game का पूरा रिव्यू आज़मा सकते हैं।

🛡️ फ़ेयर प्ले
बटन सिर्फ़ गेम खत्म होने के बाद दिखता है। चल रहे गेम्स का कभी विश्लेषण नहीं होता।

🔒 प्राइवेसी
सारा विश्लेषण आपके कंप्यूटर पर होता है। कुछ भी इकट्ठा या अपलोड नहीं किया जाता।

मुफ़्त और ओपन सोर्स (GPLv3): github.com/gabe-vand/free-chess-analysis
Chess.com या Lichess से संबद्ध नहीं।

### Images (upload once under English. Every language reuses them unless you add language-specific images)
Upload them in the order of the numbered files in `store-upload-v3.zip`:
1–5. Screenshots, 1280×800
6. Small promo tile, 440×280
7. Marquee promo tile, 1400×560

---

## Part 3. Chrome Web Store console: Privacy practices tab

**Single purpose**
Provides free engine-based post-game reviews of finished chess.com and Lichess games.

**Permission justifications** (one box each)
- **storage:** Saves finished analyses so a reopened game loads instantly, and remembers the user's settings (engine depth, board theme, language). All data stays on the device.
- **scripting:** When the extension is installed or updated, adds the "Free Review" button to chess.com and Lichess tabs that are already open, so they don't need to be reloaded. It only runs on those two sites.
- **contextMenus:** Adds one item, "Support this extension", to the right-click menu of the extension's toolbar icon.
- **Host permission https://www.chess.com/\*:** Adds the "Free Review" button to chess.com game pages, shows the review over the page, checks that a game has finished, downloads the finished game's moves for analysis, and detects the user's board and piece theme.
- **Host permission https://api.chess.com/\*:** Fetches a player's public game archive when the user searches by username.
- **Host permission https://lichess.org/\*:** Adds the "Free Review" button to finished Lichess game pages and downloads the finished game's moves from Lichess's public game export, for analysis on the device.

**Remote code:** No. All code, including the WebAssembly engine, is bundled in the package. 'wasm-unsafe-eval' in the content security policy is needed only to run the bundled Stockfish WebAssembly.

**Data usage:** Collects no user data, so leave every category unticked. Tick all three certifications.

**Privacy policy URL:** https://github.com/gabe-vand/free-chess-analysis/blob/main/PRIVACY.md
PRIVACY.md must now mention Lichess and the optional uninstall survey.

---

## Part 4. Firefox Add-ons (addons.mozilla.org) listing

- **Name:** Free Chess Review: Unlimited Stockfish Game Review
- **Summary (250 characters max):** Use the English summary above.
- **Description:** Use the English description above. AMO supports a limited set of Markdown, and the plain text works as it is.
- **Categories:** Games & Entertainment
- **Support site:** https://github.com/gabe-vand/free-chess-analysis/issues
- **License:** GNU General Public License v3.0
- **Privacy policy:** Paste the text of PRIVACY.md.
- **Screenshots:** Screenshots 1–5 (1280×800 works on AMO). AMO has no promo tiles.
- **Notes to reviewer:**
  > Stockfish 19 lite (src/engine/stockfish-19-lite-single.js and .wasm) is the unmodified build from the stockfish npm package by Nathan Rugg (GPLv3), https://github.com/nmrugg/stockfish.js. chess.js 1.4 is unmodified. All other code is unminified source. The extension analyses finished games only, and makes no network requests other than to chess.com and lichess.org for finished-game data.
