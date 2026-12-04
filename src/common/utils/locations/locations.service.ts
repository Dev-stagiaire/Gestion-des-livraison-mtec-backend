import { Injectable } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository } from "typeorm";
import { Customer } from "../../../customer/entities/customer.entity";
import { COUNTRY_CODES } from "./countries.const";
import { FilterCitiesDto } from "./dto/filter-cities.dto";

/**
 * Listes de référence pour les formulaires et les filtres (toutes les pages) :
 * - pays : codes ISO 3166-1 alpha-2 ;
 * - villes : villes distinctes déjà enregistrées (adresses des clients).
 */
@Injectable()
export class LocationsService {

    constructor(

        @InjectRepository(Customer)
        private readonly customerRepository: Repository<Customer>,
    ){}

    getCountries(): { data: string[]; count: number } {
        return {
            data: [...COUNTRY_CODES],
            count: COUNTRY_CODES.length,
        };
    }

    async getCities(filterCitiesDto: FilterCitiesDto): Promise<{ data: string[]; count: number }> {

        const baseQuery = this.customerRepository
            .createQueryBuilder('c')
            .where("TRIM(c.city) <> ''");

        if (filterCitiesDto.country) {
            baseQuery.andWhere('c.country = :country', { country: filterCitiesDto.country });
        }

        if (filterCitiesDto.searchTerm?.trim()) {
            // % et _ saisis par l'utilisateur sont cherchés tels quels
            const escapedTerm = filterCitiesDto.searchTerm.trim().replace(/[\\%_]/g, '\\$&');
            baseQuery.andWhere('c.city ILIKE :searchTerm', { searchTerm: `%${escapedTerm}%` });
        }

        const { count } = await baseQuery
            .clone()
            .select('COUNT(DISTINCT c.city)', 'count')
            .getRawOne<{ count: string }>() ?? { count: '0' };

        const rows = await baseQuery
            .select('DISTINCT c.city', 'city')
            .orderBy('city', 'ASC')
            .limit(filterCitiesDto.limit ?? 50)
            .getRawMany<{ city: string }>();

        return {
            data: rows.map((row) => row.city),
            count: Number(count),
        };
    }
}
