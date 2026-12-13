// Configuration publique de l'app (aucun secret ici : tout ce fichier est visible par les visiteurs).
window.FLAIR_CONFIG = {
  // Adresse des données publiées par le robot (Netlify redirige /data/* vers GitHub Pages)
  dataBase: "/data",
  // Jeu entre amis (module I) : laisser vide pour le mode solo uniquement.
  // La clé « anon » de Supabase est PUBLIQUE par conception (la sécurité repose sur les règles RLS).
  supabaseUrl: "",
  supabaseAnonKey: "",
  // Accès privé (période de test) : empreinte SHA-256 de "flair:" + code. Laisser vide pour ouvrir l'app à tous.
  // Ce n'est pas une vraie sécurité (les données restent lisibles par qui connaît l'adresse), juste un verrou contre les curieux.
  accessCodeHash: "1ff3b1a4811cb79e8bbaa9afb6ee04b5057c8cc35e8f8ba43eac1bbcdd836bfa",
  seasonCredits: 3000,
  minStake: 10,
  maxStakePct: 10
};
