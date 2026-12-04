import { Type } from "class-transformer";
import { IsDate, IsInt, IsString } from "class-validator";

export class MissionValidationDto{

        @Type(() => Number)
        @IsInt()
        missionId: number;
    
        @IsString()
        type: "closure" | "delivery_plan"
    
        @Type(() => Number)
        @IsInt()
        validatedBy: number;
    
        @Type(() => Date)
        @IsDate()
        validatedAt: Date;
}