import { Module } from '@nestjs/common';
import { ZonesModule } from '../zones/zones.module';
import { CatalogCache } from './catalog.cache';
import { CatalogController } from './catalog.controller';
import { CatalogService } from './catalog.service';
import { HomeFeedService } from './home-feed.service';
import { MenuRepository } from './menu.repository';
import { PopularityService } from './popularity.service';

@Module({
  imports: [ZonesModule],
  controllers: [CatalogController],
  providers: [CatalogService, MenuRepository, CatalogCache, PopularityService, HomeFeedService],
  exports: [CatalogService, MenuRepository, CatalogCache],
})
export class CatalogModule {}
