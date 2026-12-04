import { IsUUID } from "class-validator";

export class AttachementDto{
    
    @IsUUID()
    checkLocalId: string;
}