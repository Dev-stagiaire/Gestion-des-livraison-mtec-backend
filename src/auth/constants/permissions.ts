// Noms des permissions : ceux du seed (database/seeds/permission.seed.ts), vérifiés par PermissionsGuard
// via @RequiredPermission(...). Ne pas en ajouter ici sans les ajouter au seed.
export const PERM = {
    ROLE_CREATE: 'CREATE_ROLE',
    ROLE_UPDATE: 'UPDATE_ROLE',
    ROLE_READ: 'READ_ROLE',
    ROLE_DELETE: 'DELETE_ROLE',

    PERMISSION_CREATE: 'CREATE_PERMISSION',
    PERMISSION_UPDATE: 'UPDATE_PERMISSION',
    PERMISSION_READ: 'READ_PERMISSION',
    PERMISSION_DELETE: 'DELETE_PERMISSION',

    USER_CREATE: 'CREATE_USER',
    USER_UPDATE: 'UPDATE_USER',
    USER_READ: 'READ_USER',
    USER_DELETE: 'DELETE_USER',

    DRIVER_CREATE: 'CREATE_DRIVER',
    DRIVER_UPDATE: 'UPDATE_DRIVER',
    DRIVER_DELETE: 'DELETE_DRIVER',

    DELIVERY_CREATE: 'CREATE_DELIVERY',
    DELIVERY_UPDATE: 'UPDATE_DELIVERY',
    DELIVERY_DELETE: 'DELETE_DELIVERY',
    // Annulation et reprise d'une livraison (MissionController) : rôles ADMIN et PLANIFICATEUR
    DELIVERY_CANCEL: 'CANCEL_DELIVERY',

    HEAD_OFFICE_CREATE: 'CREATE_HEAD_OFFICE',
    HEAD_OFFICE_UPDATE: 'UPDATE_HEAD_OFFICE',
    HEAD_OFFICE_DELETE: 'DELETE_HEAD_OFFICE',
} as const;

export type Permission = (typeof PERM)[keyof typeof PERM];
