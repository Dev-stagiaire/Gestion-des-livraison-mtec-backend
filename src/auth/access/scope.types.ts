// Visibilité des données selon le profil du compte connecté (ScopeService.getScope) :
// - all : ni chauffeur ni client (administration, responsable) ;
// - driver : seulement les données de sa fiche chauffeur ;
// - customer : seulement les données de sa fiche client.
export type Scope =
  | { type: 'all' }
  | { type: 'driver'; driverId: number }
  | { type: 'customer'; customerId: number };
