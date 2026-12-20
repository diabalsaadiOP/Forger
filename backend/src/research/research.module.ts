import { Global, Module } from '@nestjs/common';
import { WEB_SEARCH } from '../contracts/services.js';
import { TavilySearchService } from './tavily-search.service.js';

@Global()
@Module({ providers: [TavilySearchService, { provide: WEB_SEARCH, useExisting: TavilySearchService }], exports: [WEB_SEARCH] })
export class ResearchModule {}
