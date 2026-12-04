import { Controller, Get, Query } from "@nestjs/common";
import { LocationsService } from "./locations.service";
import { FilterCitiesDto } from "./dto/filter-cities.dto";

@Controller('common/utils')
export class LocationsController {

    constructor(private readonly locationsService: LocationsService) {}

    // GET /common/utils/countries : codes ISO de tous les pays
    @Get('countries')
    getCountries() {
        return this.locationsService.getCountries();
    }

    // GET /common/utils/cities?country=MG&searchTerm=anta&limit=50 : villes distinctes, triées
    @Get('cities')
    async getCities(@Query() filterCitiesDto: FilterCitiesDto) {
        return await this.locationsService.getCities(filterCitiesDto);
    }
}
