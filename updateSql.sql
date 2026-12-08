-- EBP (SQL Server) : poids, volume et dimensions de 20 bons de livraison (SaleDocument, DocumentType = 2)
-- et des 25 articles (Item) de leurs lignes.
-- Articles : valeurs plausibles par unité de vente (carton, pack, sac, rame) d'après leur libellé ;
--   dimensions en m, volume = longueur × largeur × hauteur en m³, poids brut et net en kg.
-- Bons : totaux cohérents avec les articles = Σ quantité des lignes × poids brut / poids net / volume de l'article.
-- sysModifiedDate = GETDATE() partout : bons et articles relus à la synchro suivante (EBP n'a pas de trigger).
-- Remarque : la synchro calcule les totaux des bons depuis les lignes et les articles (Item.Weight, Item.Volume,
-- Item.NetWeight) ; elle ne lit pas TotalWeight / TotalVolume / TotalNetWeight de SaleDocument.

-- 1. Bons de livraison : totaux = Σ quantité des lignes × poids / volume des articles (section 2)
BEGIN TRANSACTION;

UPDATE SaleDocument SET TotalWeight = 166.6,    TotalNetWeight = 160,      TotalVolume = 0.2526, sysModifiedDate = GETDATE() WHERE DocumentNumber = 'VC030022';
UPDATE SaleDocument SET TotalWeight = 24.5,     TotalNetWeight = 22.7,     TotalVolume = 0.06,   sysModifiedDate = GETDATE() WHERE DocumentNumber = 'BLF34300';
UPDATE SaleDocument SET TotalWeight = 34.5,     TotalNetWeight = 29.1,     TotalVolume = 0.606,  sysModifiedDate = GETDATE() WHERE DocumentNumber = 'BLF34299';
UPDATE SaleDocument SET TotalWeight = 198.8,    TotalNetWeight = 163.54,   TotalVolume = 0.4004, sysModifiedDate = GETDATE() WHERE DocumentNumber = 'BLF34298';
UPDATE SaleDocument SET TotalWeight = 659.4,    TotalNetWeight = 586.4,    TotalVolume = 1.1401, sysModifiedDate = GETDATE() WHERE DocumentNumber = 'VC030030';
UPDATE SaleDocument SET TotalWeight = 147,      TotalNetWeight = 122.4,    TotalVolume = 0.225,  sysModifiedDate = GETDATE() WHERE DocumentNumber = 'VC030029';
UPDATE SaleDocument SET TotalWeight = 236.3,    TotalNetWeight = 191.85,   TotalVolume = 0.3683, sysModifiedDate = GETDATE() WHERE DocumentNumber = 'BLF34307';
UPDATE SaleDocument SET TotalWeight = 25.6,     TotalNetWeight = 21.12,    TotalVolume = 0.0598, sysModifiedDate = GETDATE() WHERE DocumentNumber = 'BLF34306';
UPDATE SaleDocument SET TotalWeight = 91,       TotalNetWeight = 80,       TotalVolume = 0.534,  sysModifiedDate = GETDATE() WHERE DocumentNumber = 'BLF34305';
UPDATE SaleDocument SET TotalWeight = 83.4,     TotalNetWeight = 76.91,    TotalVolume = 0.1252, sysModifiedDate = GETDATE() WHERE DocumentNumber = 'BLF34304';
UPDATE SaleDocument SET TotalWeight = 591.6,    TotalNetWeight = 560,      TotalVolume = 3.276,  sysModifiedDate = GETDATE() WHERE DocumentNumber = 'BLF34303';
UPDATE SaleDocument SET TotalWeight = 96.9,     TotalNetWeight = 86.2,     TotalVolume = 0.1651, sysModifiedDate = GETDATE() WHERE DocumentNumber = 'VC030028';
UPDATE SaleDocument SET TotalWeight = 126.2,    TotalNetWeight = 122,      TotalVolume = 0.1971, sysModifiedDate = GETDATE() WHERE DocumentNumber = 'VC030027';
UPDATE SaleDocument SET TotalWeight = 21.2,     TotalNetWeight = 20,       TotalVolume = 0.0342, sysModifiedDate = GETDATE() WHERE DocumentNumber = 'VC030026';
UPDATE SaleDocument SET TotalWeight = 925.2,    TotalNetWeight = 881.76,   TotalVolume = 1.2871, sysModifiedDate = GETDATE() WHERE DocumentNumber = 'BLF34302';
UPDATE SaleDocument SET TotalWeight = 11.6,     TotalNetWeight = 11,       TotalVolume = 0.0248, sysModifiedDate = GETDATE() WHERE DocumentNumber = 'VC030036';
UPDATE SaleDocument SET TotalWeight = 2370,     TotalNetWeight = 2340,     TotalVolume = 5.85,   sysModifiedDate = GETDATE() WHERE DocumentNumber = 'BLF34321';
UPDATE SaleDocument SET TotalWeight = 161.6,    TotalNetWeight = 129.08,   TotalVolume = 0.3926, sysModifiedDate = GETDATE() WHERE DocumentNumber = 'BLF34320';
UPDATE SaleDocument SET TotalWeight = 51.5,     TotalNetWeight = 50,       TotalVolume = 0.075,  sysModifiedDate = GETDATE() WHERE DocumentNumber = 'BLF34319';
UPDATE SaleDocument SET TotalWeight = 34.8,     TotalNetWeight = 33,       TotalVolume = 0.0744, sysModifiedDate = GETDATE() WHERE DocumentNumber = 'BLF34318';

-- 2. Articles (Item) des lignes de ces bons : dimensions en m, volume en m³ (L × l × h), poids en kg, par unité de vente
UPDATE Item SET Length = 0.12, Width = 0.12, Height = 0.1,  Volume = 0.0014, Weight = 0.35,  NetWeight = 0.3,   sysModifiedDate = GETDATE() WHERE Id = 'SM00105';
UPDATE Item SET Length = 0.3,  Width = 0.2,  Height = 0.25, Volume = 0.015,  Weight = 10.3,  NetWeight = 10,    sysModifiedDate = GETDATE() WHERE Id = 'SM00136';
UPDATE Item SET Length = 0.45, Width = 0.35, Height = 0.4,  Volume = 0.063,  Weight = 10.5,  NetWeight = 10,    sysModifiedDate = GETDATE() WHERE Id = 'SM00308';
UPDATE Item SET Length = 0.45, Width = 0.1,  Height = 0.1,  Volume = 0.0045, Weight = 0.7,   NetWeight = 0.62,  sysModifiedDate = GETDATE() WHERE Id = 'SM00314';
UPDATE Item SET Length = 0.4,  Width = 0.27, Height = 0.12, Volume = 0.013,  Weight = 10,    NetWeight = 8.16,  sysModifiedDate = GETDATE() WHERE Id = 'SM00318';
UPDATE Item SET Length = 0.3,  Width = 0.23, Height = 0.22, Volume = 0.0152, Weight = 8,     NetWeight = 6.12,  sysModifiedDate = GETDATE() WHERE Id = 'SM00320';
UPDATE Item SET Length = 0.32, Width = 0.24, Height = 0.24, Volume = 0.0184, Weight = 10.8,  NetWeight = 8.52,  sysModifiedDate = GETDATE() WHERE Id = 'SM00321';
UPDATE Item SET Length = 0.3,  Width = 0.23, Height = 0.3,  Volume = 0.0207, Weight = 11.2,  NetWeight = 9,     sysModifiedDate = GETDATE() WHERE Id = 'SM00322';
UPDATE Item SET Length = 0.3,  Width = 0.23, Height = 0.3,  Volume = 0.0207, Weight = 10.8,  NetWeight = 8.6,   sysModifiedDate = GETDATE() WHERE Id = 'SM00323';
UPDATE Item SET Length = 0.32, Width = 0.2,  Height = 0.1,  Volume = 0.0064, Weight = 4.6,   NetWeight = 3.5,   sysModifiedDate = GETDATE() WHERE Id = 'SM00363';
UPDATE Item SET Length = 0.38, Width = 0.25, Height = 0.18, Volume = 0.0171, Weight = 10.6,  NetWeight = 10,    sysModifiedDate = GETDATE() WHERE Id = 'SM00391';
UPDATE Item SET Length = 0.4,  Width = 0.3,  Height = 0.35, Volume = 0.042,  Weight = 7.95,  NetWeight = 7.5,   sysModifiedDate = GETDATE() WHERE Id = 'SM00438';
UPDATE Item SET Length = 0.38, Width = 0.25, Height = 0.2,  Volume = 0.019,  Weight = 9.4,   NetWeight = 8.16,  sysModifiedDate = GETDATE() WHERE Id = 'SM00519';
UPDATE Item SET Length = 0.6,  Width = 0.4,  Height = 0.12, Volume = 0.0288, Weight = 25.2,  NetWeight = 25,    sysModifiedDate = GETDATE() WHERE Id = 'SM00627';
UPDATE Item SET Length = 0.4,  Width = 0.3,  Height = 0.25, Volume = 0.03,   Weight = 12.6,  NetWeight = 12,    sysModifiedDate = GETDATE() WHERE Id = 'SM00740';
UPDATE Item SET Length = 0.36, Width = 0.24, Height = 0.12, Volume = 0.0104, Weight = 7.5,   NetWeight = 6.25,  sysModifiedDate = GETDATE() WHERE Id = 'SM00869';
UPDATE Item SET Length = 1,    Width = 0.65, Height = 0.06, Volume = 0.039,  Weight = 15.8,  NetWeight = 15.6,  sysModifiedDate = GETDATE() WHERE Id = 'SM00872';
UPDATE Item SET Length = 0.33, Width = 0.25, Height = 0.3,  Volume = 0.0248, Weight = 11.6,  NetWeight = 11,    sysModifiedDate = GETDATE() WHERE Id = 'SM00879';
UPDATE Item SET Length = 0.45, Width = 0.3,  Height = 0.25, Volume = 0.0338, Weight = 5.6,   NetWeight = 4.8,   sysModifiedDate = GETDATE() WHERE Id = 'SM00912';
UPDATE Item SET Length = 0.18, Width = 0.12, Height = 0.3,  Volume = 0.0065, Weight = 2.3,   NetWeight = 2.15,  sysModifiedDate = GETDATE() WHERE Id = 'SM01074';
UPDATE Item SET Length = 0.18, Width = 0.12, Height = 0.28, Volume = 0.006,  Weight = 2.45,  NetWeight = 2.27,  sysModifiedDate = GETDATE() WHERE Id = 'SM01075';
UPDATE Item SET Length = 0.5,  Width = 0.35, Height = 0.3,  Volume = 0.0525, Weight = 3.8,   NetWeight = 3.1,   sysModifiedDate = GETDATE() WHERE Id = 'SM01210';
UPDATE Item SET Length = 0.3,  Width = 0.2,  Height = 0.25, Volume = 0.015,  Weight = 0.75,  NetWeight = 0.62,  sysModifiedDate = GETDATE() WHERE Id = 'SM01211';
UPDATE Item SET Length = 0.35, Width = 0.22, Height = 0.3,  Volume = 0.0231, Weight = 1.1,   NetWeight = 0.95,  sysModifiedDate = GETDATE() WHERE Id = 'SM01212';
UPDATE Item SET Length = 0.5,  Width = 0.4,  Height = 0.3,  Volume = 0.06,   Weight = 4.2,   NetWeight = 3.6,   sysModifiedDate = GETDATE() WHERE Id = 'SM01283';

-- Contrôle : 20 bons et 25 articles attendus
SELECT DocumentNumber, TotalWeight, TotalNetWeight, TotalVolume, sysModifiedDate
FROM SaleDocument
WHERE DocumentNumber IN ('VC030022','BLF34300','BLF34299','BLF34298','VC030030','VC030029','BLF34307','BLF34306','BLF34305','BLF34304',
                         'BLF34303','VC030028','VC030027','VC030026','BLF34302','VC030036','BLF34321','BLF34320','BLF34319','BLF34318');

SELECT Id, Caption, Length, Width, Height, Volume, Weight, NetWeight, sysModifiedDate
FROM Item
WHERE Id IN ('SM00105','SM00136','SM00308','SM00314','SM00318','SM00320','SM00321','SM00322','SM00323','SM00363','SM00391','SM00438','SM00519',
             'SM00627','SM00740','SM00869','SM00872','SM00879','SM00912','SM01074','SM01075','SM01210','SM01211','SM01212','SM01283');

COMMIT TRANSACTION;   -- ou ROLLBACK TRANSACTION si le contrôle ne convient pas
