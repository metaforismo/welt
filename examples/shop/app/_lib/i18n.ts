export type Lang = "en" | "it";

export const SUPPORTED_LANGS: readonly Lang[] = ["en", "it"];

export function isLang(value: string | undefined): value is Lang {
  return value === "en" || value === "it";
}

export interface Copy {
  readonly shopName: string;
  readonly navCatalog: string;
  readonly navSearch: string;
  readonly navCart: string;
  readonly navManifesto: string;
  readonly navAdmin: string;
  readonly navSignIn: string;
  readonly navSignOut: string;
  readonly toggleTheme: string;
  readonly catalogHeading: string;
  readonly addToCart: string;
  readonly adding: string;
  readonly inStock: string;
  readonly viewProduct: string;
  readonly recommendationsTitle: string;
  readonly recommendationsLoading: string;
  readonly searchHeading: string;
  readonly searchPlaceholder: string;
  readonly searchSubmit: string;
  readonly searchNoResults: string;
  readonly cartHeading: string;
  readonly cartEmpty: string;
  readonly cartTotal: string;
  readonly cartClear: string;
  readonly remove: string;
  readonly signInHeading: string;
  readonly emailLabel: string;
  readonly passwordLabel: string;
  readonly signInButton: string;
  readonly adminHeading: string;
  readonly manifestoHeading: string;
  readonly notFoundHeading: string;
  readonly notFoundBody: string;
  readonly backToShop: string;
}

const DICT: Readonly<Record<Lang, Copy>> = {
  en: {
    shopName: "Welt Workshop",
    navCatalog: "Catalog",
    navSearch: "Search",
    navCart: "Cart",
    navManifesto: "Manifesto",
    navAdmin: "Admin",
    navSignIn: "Sign in",
    navSignOut: "Sign out",
    toggleTheme: "Toggle theme",
    catalogHeading: "Workshop catalog",
    addToCart: "Add to cart",
    adding: "Adding...",
    inStock: "in stock",
    viewProduct: "View details",
    recommendationsTitle: "Recommended pairings",
    recommendationsLoading: "Loading workshop pairings...",
    searchHeading: "Search catalog",
    searchPlaceholder: "Search boots, leather, cedar...",
    searchSubmit: "Search",
    searchNoResults: "No products matched your query.",
    cartHeading: "Your cart",
    cartEmpty: "Your cart is empty.",
    cartTotal: "Total",
    cartClear: "Clear cart",
    remove: "Remove",
    signInHeading: "Staff sign in",
    emailLabel: "Email",
    passwordLabel: "Password",
    signInButton: "Sign in",
    adminHeading: "Workshop admin",
    manifestoHeading: "Built to be resoled",
    notFoundHeading: "Page not found",
    notFoundBody: "The item or page you requested is not in the workshop.",
    backToShop: "Back to catalog",
  },
  it: {
    shopName: "Bottega Welt",
    navCatalog: "Catalogo",
    navSearch: "Cerca",
    navCart: "Carrello",
    navManifesto: "Manifesto",
    navAdmin: "Gestione",
    navSignIn: "Accedi",
    navSignOut: "Esci",
    toggleTheme: "Cambia tema",
    catalogHeading: "Catalogo della bottega",
    addToCart: "Aggiungi al carrello",
    adding: "Aggiunta...",
    inStock: "disponibili",
    viewProduct: "Dettagli",
    recommendationsTitle: "Abbinamenti consigliati",
    recommendationsLoading: "Caricamento abbinamenti...",
    searchHeading: "Cerca nel catalogo",
    searchPlaceholder: "Cerca stivali, cuoio, cedro...",
    searchSubmit: "Cerca",
    searchNoResults: "Nessun prodotto corrisponde alla ricerca.",
    cartHeading: "Il tuo carrello",
    cartEmpty: "Il carrello è vuoto.",
    cartTotal: "Totale",
    cartClear: "Svuota carrello",
    remove: "Rimuovi",
    signInHeading: "Accesso staff",
    emailLabel: "Email",
    passwordLabel: "Password",
    signInButton: "Accedi",
    adminHeading: "Gestione bottega",
    manifestoHeading: "Fatto per essere risuolato",
    notFoundHeading: "Pagina non trovata",
    notFoundBody: "L'articolo o la pagina richiesta non è presente in bottega.",
    backToShop: "Torna al catalogo",
  },
};

export function getCopy(lang: Lang): Copy {
  return DICT[lang];
}

export function formatPrice(cents: number, lang: Lang): string {
  const amount = (cents / 100).toFixed(2);
  return lang === "it" ? `€${amount.replace(".", ",")}` : `$${amount}`;
}
