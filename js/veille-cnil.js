/**
 * veille-cnil.js — Composant Veille Technologique (Flux RSS CNIL + IA Groq)
 * ---------------------------------------------------------------------------
 * RÔLE DE CE FICHIER
 * Afficher, dans la section « Veille » du portfolio, les dernières actualités
 * de la CNIL (cybersécurité, RGPD, protection des données), résumées et
 * classées par une IA.
 *
 * FONCTIONNEMENT GLOBAL DU DISPOSITIF (voir veille-architecture.html)
 *   1. Toutes les 6 h, un scénario Make lit le flux RSS de la CNIL
 *      (https://www.cnil.fr/fr/rss.xml).
 *   2. Pour chaque article, Make appelle l'API Groq (modèle openai/gpt-oss-20b)
 *      qui renvoie : un résumé court, une catégorie et un niveau de criticité.
 *   3. Make assemble le tout dans un fichier JSON et le publie dans le dépôt
 *      GitHub (data/veille.json) : chaque mise à jour = un commit.
 *   4. GitHub Pages redéploie le site.
 *   5. CE SCRIPT, exécuté dans le navigateur du visiteur, lit simplement
 *      data/veille.json et construit les cartes.
 *
 * POURQUOI CE CHOIX ?
 *   - La clé API Groq reste dans Make : elle n'est jamais exposée dans ce
 *     code public (n'importe qui peut lire le JavaScript d'un site).
 *   - Le visiteur ne déclenche aucun appel à l'IA : la page reste rapide et
 *     le quota Groq n'est pas consommé à chaque visite.
 *   - Le JSON est servi par le même domaine que le site : pas de souci CORS.
 *
 * CYCLE D'AFFICHAGE
 *   squelettes de chargement -> lecture du JSON -> cartes (ou message d'erreur)
 *
 * SÉCURITÉ
 *   Les textes reçus sont insérés avec `textContent` (jamais `innerHTML`) et
 *   les liens sont filtrés (http/https uniquement) : protection contre le XSS.
 */

// ============================================================================
// CONFIGURATION
// ============================================================================
const CNIL_CONFIG = {
    // Chemin du fichier JSON réécrit automatiquement par le scénario Make
    // (RSS CNIL -> Groq -> GitHub). Chemin relatif = même domaine que le site.
    feedUrl: './data/veille.json',
    // Copie de secours (dernière version valide), jamais modifiée par Make.
    // Utilisée si veille.json est vide, illisible ou introuvable.
    backupUrl: './data/veille-backup.json',
    // Nombre maximum de cartes affichées
    maxArticles: 6,
    // Texte du badge si un article n'a pas de catégorie
    sourceLabel: 'CNIL'
};

/**
 * Données d'aperçu (« mode démo ») affichées UNIQUEMENT si `feedUrl` est vide.
 * Comme `feedUrl` pointe vers data/veille.json, elles ne s'affichent plus en
 * temps normal ; elles sont gardées comme solution de secours.
 */
const CNIL_PREVIEW_FALLBACK = [
    {
        title: 'Aperçu — En attente du flux RSS CNIL',
        date: new Date().toISOString(),
        excerpt:
            'Connectez votre script de récupération ou fichier JSON dans js/veille-cnil.js pour afficher automatiquement les dernières publications de la CNIL (RGPD, cybersécurité, sanctions et recommandations).',
        url: 'https://www.cnil.fr/fr/actualites',
        badge: 'CNIL'
    },
    {
        title: 'Exemple de carte — Sécurité des données personnelles & conformité RGPD',
        date: new Date(Date.now() - 86400000 * 3).toISOString(),
        excerpt:
            'Chaque carte affiche le badge source, la date de publication formatée, le titre complet, un extrait limité à trois lignes ainsi qu’un lien direct vers l’article officiel.',
        url: 'https://www.cnil.fr/fr/thematiques/securite-des-donnees',
        badge: 'CNIL'
    },
    {
        title: 'Exemple de carte — État de chargement (Skeleton) & gestion d’erreur',
        date: new Date(Date.now() - 86400000 * 7).toISOString(),
        excerpt:
            'Cliquez sur le bouton « Actualiser » ci-dessus pour prévisualiser l’animation du skeleton loader avant l’injection des articles.',
        url: 'https://www.cnil.fr/fr',
        badge: 'CNIL'
    }
];

// Au chargement de la page : on branche le bouton « Actualiser » puis on lance
// un premier chargement du flux.
document.addEventListener('DOMContentLoaded', () => {
    const refreshBtn = document.getElementById('veille-refresh-btn');
    if (refreshBtn) {
        refreshBtn.addEventListener('click', () => loadCnilFeed());
    }

    loadCnilFeed();
});

/**
 * Fonction principale : orchestre tout le cycle de chargement.
 *   1. affiche des cartes « squelettes » animées pendant l'attente ;
 *   2. récupère les articles (fetchCustomCnilArticles) ;
 *   3. affiche les cartes, un état vide ou un message d'erreur ;
 *   4. met à jour la barre d'état et écrit une trace dans la console.
 * Appelée au chargement de la page et à chaque clic sur « Actualiser ».
 */
async function loadCnilFeed() {
    // Conteneur des cartes et texte d'état (définis dans index.html)
    const grid = document.getElementById('veille-grid');
    const statusText = document.getElementById('veille-status-text');

    // Si la section n'existe pas sur la page, on ne fait rien
    if (!grid) return;

    // Étape 1 : squelettes de chargement
    renderSkeletons(grid, CNIL_CONFIG.maxArticles);
    if (statusText) {
        statusText.textContent = 'Synchronisation du flux RSS CNIL...';
    }

    try {
        // Étape 2 : lecture de data/veille.json (peut lever une erreur réseau)
        const articles = await fetchCustomCnilArticles();

        if (articles === null) {
            // Aucun flux branché pour le moment : affichage propre du mode aperçu
            await wait(350);
            renderArticles(grid, CNIL_PREVIEW_FALLBACK);
            if (statusText) {
                statusText.textContent = 'Mode aperçu · Prêt pour le branchement RSS CNIL';
            }
            return;
        }

        // Le fichier existe mais ne contient aucun article
        if (!Array.isArray(articles) || articles.length === 0) {
            renderEmptyState(grid);
            if (statusText) {
                statusText.textContent = 'Aucun article disponible pour le moment';
            }
            return;
        }

        // Étape 3 : affichage des cartes (limité à maxArticles)
        const limitedArticles = articles.slice(0, CNIL_CONFIG.maxArticles);
        renderArticles(grid, limitedArticles);

        // Étape 4 : barre d'état. On affiche la date de génération écrite par
        // Make (meta.generatedAt) : si elle date de plus de 6 h, c'est que le
        // scénario n'a pas tourné -> premier indice à vérifier dans les logs Make.
        if (statusText) {
            const generated = lastFeedMeta && lastFeedMeta.generatedAt
                ? new Date(lastFeedMeta.generatedAt).toLocaleString('fr-FR', {
                      day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit'
                  })
                : 'inconnue';
            statusText.textContent = usedBackupFeed
                ? `Make + Groq · ${limitedArticles.length} articles (copie de secours du ${generated})`
                : `Make + Groq · ${limitedArticles.length} articles résumés par IA (maj ${generated})`;
        }
        // Trace côté client (contrôle par les logs) : visible dans
        // Safari › Développement › Console. L'executionId permet de retrouver
        // l'exécution correspondante dans l'historique du scénario Make.
        console.info('[Veille CNIL] Flux chargé', {
            generatedAt: lastFeedMeta?.generatedAt,
            executionId: lastFeedMeta?.executionId,
            model: lastFeedMeta?.model,
            status: lastFeedMeta?.status,
            source: usedBackupFeed ? 'sauvegarde' : 'flux Make',
            count: limitedArticles.length
        });
    } catch (error) {
        // Fichier introuvable (404), réseau coupé ou JSON invalide :
        // on garde une trace dans la console et on affiche un message clair
        // avec un bouton « Réessayer », au lieu d'une section vide.
        console.error('[Veille CNIL] Erreur de chargement :', error);
        renderErrorState(
            grid,
            'Impossible de récupérer le flux RSS de la CNIL pour le moment. Vérifiez la source ou la politique CORS.'
        );
        if (statusText) {
            statusText.textContent = 'Erreur de synchronisation du flux';
        }
    }
}

/**
 * ============================================================================
 * RÉCUPÉRATION DU FICHIER data/veille.json PRODUIT PAR MAKE
 * ----------------------------------------------------------------------------
 * Structure du fichier écrit par Make :
 * {
 *   "meta": {                      // informations sur l'exécution Make
 *     "generatedAt": "2026-…Z",    // date/heure de génération
 *     "model": "openai/gpt-oss-20b",
 *     "executionId": "…",          // identifiant de l'exécution Make
 *     "status": "success",
 *     "count": 6
 *   },
 *   "items": [                     // un objet par article CNIL
 *     {
 *       "title": "…",              // titre (venant du flux RSS)
 *       "date": "…",               // date de publication (RSS)
 *       "url": "https://www.cnil.fr/…",
 *       "summary": "…",            // résumé écrit par Groq
 *       "category": "Sanction",    // catégorie choisie par Groq
 *       "criticality": "haute"     // faible / moyenne / haute (Groq)
 *     }
 *   ]
 * }
 * La fonction renvoie un tableau d'articles « normalisés » (mêmes noms de
 * champs quel que soit le format reçu), ou `null` si aucun flux n'est configuré.
 * ============================================================================
 */

// Dernières métadonnées lues (meta), réutilisées pour la barre d'état et les logs
let lastFeedMeta = null;
// Vrai si les articles affichés viennent de la copie de secours
let usedBackupFeed = false;

/**
 * Télécharge un fichier JSON de veille et renvoie sa liste d'articles.
 * Lève une erreur si le fichier est introuvable, vide, invalide ou sans
 * article : c'est ce qui déclenche le repli sur la copie de secours.
 */
async function readFeedFile(url) {
    // `cache: 'no-store'` force le navigateur à relire la dernière version
    // publiée par Make au lieu d'une copie en cache.
    const response = await fetch(url, { cache: 'no-store' });
    if (!response.ok) {
        throw new Error(`Erreur HTTP ${response.status} sur ${url}`);
    }

    // On lit d'abord le texte brut : un fichier vide (0 octet) est détecté
    // explicitement au lieu de provoquer une erreur JSON peu claire.
    const text = await response.text();
    if (!text.trim()) {
        throw new Error(`Fichier vide : ${url}`);
    }

    const data = JSON.parse(text);

    // On accepte deux formats : { meta, items } (format Make) ou un simple tableau
    const list = Array.isArray(data) ? data : data.items || [];
    if (list.length === 0) {
        throw new Error(`Aucun article dans ${url}`);
    }

    return { list, meta: Array.isArray(data) ? null : data.meta || null };
}

async function fetchCustomCnilArticles() {
    // Pas d'URL configurée -> mode aperçu
    if (!CNIL_CONFIG.feedUrl) {
        return null;
    }

    let feed;
    try {
        // Cas normal : le fichier publié par Make
        feed = await readFeedFile(CNIL_CONFIG.feedUrl);
        usedBackupFeed = false;
    } catch (error) {
        // Le fichier Make est inutilisable : on le signale dans la console
        // (contrôle par les logs) puis on affiche la copie de secours.
        // Si la copie de secours échoue aussi, l'erreur remonte au catch de
        // loadCnilFeed qui affiche le message d'erreur.
        console.warn('[Veille CNIL] Flux principal inutilisable, repli sur la sauvegarde :', error.message);
        feed = await readFeedFile(CNIL_CONFIG.backupUrl);
        usedBackupFeed = true;
    }

    lastFeedMeta = feed.meta;
    const list = feed.list;

    // Normalisation : chaque article est converti au format attendu par
    // renderArticles(). Les `||` donnent une valeur de repli si un champ manque.
    return list.map((item) => ({
        title: item.title || 'Article CNIL',
        date: item.pubDate || item.isoDate || item.date || '',
        excerpt: stripHtmlTags(
            item.summary || item.excerpt || item.description || item.contentSnippet || ''
        ),
        url: sanitizeUrl(item.link || item.url || 'https://www.cnil.fr'),
        badge: item.category || item.badge || CNIL_CONFIG.sourceLabel,
        criticality: item.criticality || ''
    }));
}

/**
 * Affiche N cartes « squelettes » (rectangles gris animés) pendant le
 * chargement, pour que la mise en page ne saute pas à l'arrivée des données.
 */
function renderSkeletons(container, count = 6) {
    container.innerHTML = '';
    const fragment = document.createDocumentFragment();

    for (let i = 0; i < count; i += 1) {
        const card = document.createElement('div');
        card.className = 'skeleton-card';
        card.setAttribute('aria-hidden', 'true');
        card.innerHTML = `
            <div class="skeleton-row">
                <div class="skeleton-line sk-badge"></div>
                <div class="skeleton-line sk-date"></div>
            </div>
            <div class="skeleton-line sk-title"></div>
            <div class="skeleton-line sk-title-short"></div>
            <div class="skeleton-line sk-text"></div>
            <div class="skeleton-line sk-text"></div>
            <div class="skeleton-line sk-text-short"></div>
            <div class="skeleton-line sk-link"></div>
        `;
        fragment.appendChild(card);
    }

    container.appendChild(fragment);
}

/**
 * Construit une carte par article.
 * Chaque élément est créé avec document.createElement et rempli avec
 * `textContent` : même si un titre ou un résumé contenait du code HTML ou
 * JavaScript, il serait affiché comme du texte et jamais exécuté (anti-XSS).
 * Contenu d'une carte : catégorie (badge), criticité, date, titre, résumé
 * IA et lien vers l'article original sur cnil.fr.
 */
function renderArticles(container, articles) {
    container.innerHTML = '';
    const fragment = document.createDocumentFragment();

    articles.forEach((article) => {
        const card = document.createElement('article');
        card.className = 'tech-card veille-card';

        const topWrap = document.createElement('div');

        const metaRow = document.createElement('div');
        metaRow.className = 'veille-card-top';

        const badge = document.createElement('span');
        badge.className = 'cnil-badge';
        badge.textContent = article.badge || CNIL_CONFIG.sourceLabel;

        const dateEl = document.createElement('time');
        dateEl.className = 'veille-date';
        if (article.date) {
            dateEl.setAttribute('datetime', article.date);
        }
        dateEl.textContent = formatDateFr(article.date);

        metaRow.append(badge);
        // Pastille de criticité attribuée par Groq. La classe CSS dépend de la
        // valeur (accents retirés) : veille-crit-faible / -moyenne / -haute,
        // ce qui donne une couleur différente (voir css/components.css).
        if (article.criticality) {
            const crit = document.createElement('span');
            crit.className = `veille-crit veille-crit-${String(article.criticality)
                .normalize('NFD').replace(/[^a-z]/gi, '').toLowerCase()}`;
            crit.textContent = `Criticité ${article.criticality}`;
            metaRow.append(crit);
        }
        metaRow.append(dateEl);

        const title = document.createElement('h3');
        title.className = 'veille-title';
        title.textContent = article.title || 'Publication CNIL';

        const excerpt = document.createElement('p');
        excerpt.className = 'veille-excerpt';
        excerpt.textContent =
            article.excerpt || 'Consultez l’article complet directement sur le site officiel de la CNIL.';

        topWrap.append(metaRow, title, excerpt);

        const link = document.createElement('a');
        link.className = 'veille-link';
        link.href = sanitizeUrl(article.url);
        link.target = '_blank'; // ouvre l'article dans un nouvel onglet
        // noopener : la page ouverte ne peut pas manipuler notre onglet
        link.rel = 'noopener noreferrer';
        link.textContent = 'Lire l’article source ';

        const arrow = document.createElement('span');
        arrow.setAttribute('aria-hidden', 'true');
        arrow.textContent = '↗';
        link.appendChild(arrow);

        card.append(topWrap, link);
        fragment.appendChild(card);
    });

    container.appendChild(fragment);
}

/**
 * Affichage propre en cas d'erreur réseau / CORS / parsing
 */
function renderErrorState(container, message) {
    container.innerHTML = '';

    const box = document.createElement('div');
    box.className = 'veille-error';
    box.setAttribute('role', 'alert');

    const info = document.createElement('div');
    info.className = 'veille-error-info';

    const title = document.createElement('h3');
    title.textContent = 'Flux RSS CNIL indisponible';

    const desc = document.createElement('p');
    desc.textContent = message;

    info.append(title, desc);

    const retryBtn = document.createElement('button');
    retryBtn.type = 'button';
    retryBtn.className = 'btn btn-secondary';
    retryBtn.textContent = 'Réessayer';
    retryBtn.addEventListener('click', () => loadCnilFeed());

    box.append(info, retryBtn);
    container.appendChild(box);
}

/**
 * État vide si le flux ne renvoie aucun élément
 */
function renderEmptyState(container) {
    container.innerHTML = '';

    const box = document.createElement('div');
    box.className = 'tech-card';
    box.style.gridColumn = '1 / -1';

    const text = document.createElement('p');
    text.textContent = 'Aucun article récent trouvé dans le flux CNIL.';
    box.appendChild(text);

    container.appendChild(box);
}

/* ==========================================================================
   Fonctions utilitaires
   ========================================================================== */

// Convertit une date ISO (ex. 2026-12-15T13:00:00+01:00) en « 15 déc. 2026 »
function formatDateFr(dateValue) {
    if (!dateValue) return 'Date inconnue';
    const parsed = new Date(dateValue);
    if (Number.isNaN(parsed.getTime())) return String(dateValue);

    return parsed.toLocaleDateString('fr-FR', {
        day: '2-digit',
        month: 'short',
        year: 'numeric'
    });
}

// Retire les balises HTML d'un texte et compacte les espaces.
// Le div temporaire n'est jamais ajouté à la page : il sert seulement à
// extraire le texte brut.
function stripHtmlTags(html) {
    if (!html) return '';
    const temp = document.createElement('div');
    temp.innerHTML = html;
    return (temp.textContent || temp.innerText || '').replace(/\s+/g, ' ').trim();
}

// N'accepte que les liens http:// ou https:// : bloque par exemple les liens
// « javascript:… » qui pourraient exécuter du code au clic.
// En cas de lien invalide, renvoie le site de la CNIL.
function sanitizeUrl(url) {
    try {
        const parsed = new URL(url, window.location.origin);
        if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
            return parsed.href;
        }
    } catch {
        // Fallback sécurisé
    }
    return 'https://www.cnil.fr';
}

// Petite pause (en millisecondes), utilisée pour le mode aperçu
function wait(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

// Fonctions exposées globalement : permettent par exemple de relancer le
// chargement depuis la console du navigateur avec VeilleCNIL.reload()
window.VeilleCNIL = {
    reload: loadCnilFeed,
    renderArticles: (articles) => {
        const grid = document.getElementById('veille-grid');
        if (grid) renderArticles(grid, articles);
    },
    renderError: (msg) => {
        const grid = document.getElementById('veille-grid');
        if (grid) renderErrorState(grid, msg);
    }
};
