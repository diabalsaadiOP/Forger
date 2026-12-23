import { Module } from '@nestjs/common';
import { LiveEditController } from './live-edit.controller.js';
import { LiveEditService } from './live-edit.service.js';

@Module({ controllers: [LiveEditController], providers: [LiveEditService] })
export class LiveEditModule {}
