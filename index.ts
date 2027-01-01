import { AdminForthPlugin, AdminForthResource, IAdminForth, Filters, AdminUser, encodeRecordId } from "adminforth";
import { PluginOptions } from "./types.js";

type ResourceHooks = NonNullable<AdminForthResource['hooks']>;
// core fills every hook list of a resource with an array before plugins modify the resource config
type FilledResourceHooks = { [K in keyof ResourceHooks]-?: Required<NonNullable<ResourceHooks[K]>> };

export default class MarkdownPlugin extends AdminForthPlugin {
  options: PluginOptions;
  resourceConfig!: AdminForthResource;
  adminforth!: IAdminForth;
  uploadPlugin?: AdminForthPlugin;
  attachmentResource!: AdminForthResource;

  constructor(options: PluginOptions) {
    super(options, import.meta.url);
    this.options = options;
  }

  instanceUniqueRepresentation(pluginOptions: any): string {
    return pluginOptions.fieldName;
  }

  // Placeholder for future Upload Plugin API integration.
  // For now, treat all extracted URLs as plugin-owned public URLs.
  async isUrlFromPlugin(url: string): Promise<boolean> {
    if (!this.uploadPlugin) return false;
    try {
      const uploadPlugin = this.uploadPlugin as any;
      if (typeof uploadPlugin.isInternalUrl === 'function') {
        return await uploadPlugin.isInternalUrl(url);
      } else {
        throw new Error ('Please update upload plugin and storage adapter')
      }
    } catch (err) {
      console.error(`[MarkdownPlugin] Error checking URL ${url}:`, err);
    }
    return false;
  }

  validateConfigAfterDiscover(adminforth: IAdminForth, resourceConfig: AdminForthResource) {
    this.adminforth = adminforth;
    const column = resourceConfig.columns.find(c => c.name === this.options.fieldName);
    if (!column) {
      throw new Error(`Column ${this.options.fieldName} not found in resource ${resourceConfig.label}`);
    }
    const validDataTypes = ['string', 'text', 'richtext'];

    if (!validDataTypes.includes(column.type!)) {
      throw new Error(`Column ${this.options.fieldName} must be of type 'string', 'text' or 'richtext'.`);
    }
  }

  async modifyResourceConfig(adminforth: IAdminForth, resourceConfig: AdminForthResource) {
    super.modifyResourceConfig(adminforth, resourceConfig);
    this.resourceConfig = resourceConfig;

    const fieldName = this.options.fieldName;
    const column = resourceConfig.columns.find(c => c.name === fieldName);
    if (!column) {
      throw new Error(`Column ${fieldName} not found in resource ${resourceConfig.label}`);
    }
    if (!column.components) {
      column.components = {};
    }
    if (this.options.attachments) {
      const resource = await adminforth.config.resources.find(r => r.resourceId === this.options.attachments!.attachmentResource);
      if (!resource) {
        throw new Error(`Resource '${this.options.attachments!.attachmentResource}' not found`);
      }
      this.attachmentResource = resource;
      const field = await resource.columns.find(c => c.name === this.options.attachments!.attachmentFieldName);
      if (!field) {
        throw new Error(`Field '${this.options.attachments!.attachmentFieldName}' not found in resource '${this.options.attachments!.attachmentResource}'`);
      }

      if (this.options.attachments.attachmentTitleFieldName) {
        const titleField = await resource.columns.find(c => c.name === this.options.attachments!.attachmentTitleFieldName);
        if (!titleField) {
          throw new Error(`Field '${this.options.attachments!.attachmentTitleFieldName}' not found in resource '${this.options.attachments!.attachmentResource}'`);
        }
      }

      if (this.options.attachments.attachmentAltFieldName) {
        const altField = await resource.columns.find(c => c.name === this.options.attachments!.attachmentAltFieldName);
        if (!altField) {
          throw new Error(`Field '${this.options.attachments!.attachmentAltFieldName}' not found in resource '${this.options.attachments!.attachmentResource}'`);
        }
      }
      
      const plugin = await adminforth.activatedPlugins.find(p => 
        p.resourceConfig!.resourceId === this.options.attachments!.attachmentResource && 
        p.pluginOptions.pathColumnName === this.options.attachments!.attachmentFieldName
      );
      if (!plugin) {
        throw new Error(`Upload plugin for attachment field '${this.options.attachments!.attachmentFieldName}' not found in resource '${this.options.attachments!.attachmentResource}', please check if Upload Plugin is installed on the field ${this.options.attachments!.attachmentFieldName}`);
      }

      if (!plugin.pluginOptions.storageAdapter.objectCanBeAccesedPublicly()) {
        throw new Error(`Upload Plugin for attachment field '${this.options.attachments!.attachmentFieldName}' in resource '${this.options.attachments!.attachmentResource}' 
          uses adapter which is not configured to store objects in public way, so it will produce only signed private URLs which can not be used in HTML text of blog posts.
          Please configure adapter in such way that it will store objects publicly (e.g.  for S3 use 'public-read' ACL).  
        `);
      }
      this.uploadPlugin = plugin as AdminForthPlugin;
    }

    column.components.show = {
      file: this.componentPath("MarkdownRenderer.vue"),
      meta: {
        pluginInstanceId: this.pluginInstanceId,
        columnName: fieldName,
        compactShowPreview: this.options.compactShowPreview ?? true,
        maxShowViewContainerHeightPx: this.options.maxShowViewContainerHeightPx,
      },
    };

    column.components.list = {
      file: this.componentPath("MarkdownRenderer.vue"),
      meta: {
        pluginInstanceId: this.pluginInstanceId,
        columnName: fieldName,
        compactShowPreview: this.options.compactShowPreview ?? true,
        maxShowViewContainerHeightPx: this.options.maxShowViewContainerHeightPx,
      },
    };

    column.components.edit = {
      file: this.componentPath("MarkdownEditor.vue"),
      meta: {
        pluginInstanceId: this.pluginInstanceId,
        columnName: fieldName,
        uploadPluginInstanceId: this.uploadPlugin?.pluginInstanceId,
      },
    };
    
    column.components.create = {
      file: this.componentPath("MarkdownEditor.vue"),
      meta: {
        pluginInstanceId: this.pluginInstanceId,
        columnName: fieldName,
        uploadPluginInstanceId: this.uploadPlugin?.pluginInstanceId,
      },
    };

    const topPanelSettings = this.options.topPanelSettings || {};

    const commonMeta = {
      pluginInstanceId: this.pluginInstanceId,
      columnName: fieldName,
      uploadPluginInstanceId: this.uploadPlugin?.pluginInstanceId,
      topPanelSettings: topPanelSettings, 
    };

    column.components.edit = {
      file: this.componentPath("MarkdownEditor.vue"),
      meta: commonMeta,
    };
      
    column.components.create = {
      file: this.componentPath("MarkdownEditor.vue"),
      meta: commonMeta,
    };

    const attachmentsConfig = this.options.attachments;
    if (attachmentsConfig) {
      const attachmentPkName = this.attachmentResource.columns.find(c => c.primaryKey)!.name;
      const hooks = resourceConfig.hooks as FilledResourceHooks;

      type AttachmentMeta = { key: string; alt: string | null; title: string | null; onlyMentioned?: boolean };

      const stripQueryAndHash = (value: string) => value.split('#')[0].split('?')[0];

      const extractKeyFromUrl = (url: string) => {
        // Supports absolute https/http URLs and protocol-relative URLs.
        // Returns the object key as a path without leading slashes.
        try {
          const normalized = url.startsWith('//') ? `https:${url}` : url;
          const u = new URL(normalized);
          return u.pathname.replace(/^\/+/, '');
        } catch {
          // Fallback: strip scheme/host if it looks like a URL, otherwise treat as a path.
          const key = stripQueryAndHash(url).replace(/^https?:\/\/[^\/]+\/+/, '').replace(/^\/+/, '');

          // since only local storage adapter returns non-URL paths
          // we need to cut-off express-base
          // e.g. /uploaded-static/cars_description_images-74bbe25a154500c4a2fcb91fb91cea75/sqlite/images_1775114133312.webp
          // should become /sqlite/images_1775114133312.webp
          const cutted = key.split("/").filter(Boolean).slice(2).join("/");
          return cutted;
        }
      };

      const shouldTrackUrl = (url: string) => {
        try {
          return this.isUrlFromPlugin(url);
        } catch (err) {
          console.error('Error checking URL ownership', url, err);
          return false;
        }
      };

      const getKeyFromTrackedUrl = async (rawUrl: string): Promise<string | null> => {
        const srcTrimmed = rawUrl.trim().replace(/^<|>$/g, '');
        if (!srcTrimmed || srcTrimmed.startsWith('data:') || srcTrimmed.startsWith('javascript:')) {
          return null;
        }
        const isInternal = await this.isUrlFromPlugin(srcTrimmed);
        if (!isInternal) {
          return null;
        }
        if (!shouldTrackUrl(srcTrimmed)) {
          return null;
        }
        const keyFromUploadPlugin = await (this.uploadPlugin as any).getKeyFromUrl?.(srcTrimmed);
        if (keyFromUploadPlugin) {
          return keyFromUploadPlugin;
        }
        // an address which the storage does not build now, e.g. from before a change of its base URL
        const srcNoQuery = stripQueryAndHash(srcTrimmed);
        const key = extractKeyFromUrl(srcNoQuery);
        if (!key) {
          return null;
        }
        try { return decodeURIComponent(key); } catch { return null; }
      };

      const upsertMeta = (
        byKey: Map<string, AttachmentMeta>,
        key: string,
        next: { alt?: string | null; title?: string | null }
      ) => {
        const existing = byKey.get(key);
        if (!existing) {
          byKey.set(key, {
            key,
            alt: next.alt ?? null,
            title: next.title ?? null,
          });
          return;
        }

        if ((existing.alt === null || existing.alt === '') && next.alt !== undefined && next.alt !== null) {
          existing.alt = next.alt;
        }
        if ((existing.title === null || existing.title === '') && next.title !== undefined && next.title !== null) {
          existing.title = next.title;
        }
      };

      const normalizeAttachmentTitleForDb = (title: string | null): string | null => {
        // we can llow to use [xx] in titles, for some meta classes - so they will nto go to attachment titles, but will be available in the ending markdown
        if (title === null) {
          return null;
        }
        // trim before the end-anchored regex: a leading \s* in it rescans every whitespace run, quadratic on crafted titles
        const cleaned = title
          .trim()
          .replace(/(?:\([^()]*\)|\[[^\[\]]*\])$/, '')
          .trim();
        return cleaned || null;
      };

      const getAttachmentMetas = async (markdown: string, existingKeys: string[] = []): Promise<AttachmentMeta[]> => {
        if (!markdown) {
          return [];
        }

        // Markdown image syntax: ![alt](src) or ![alt](src "title") or ![alt](src 'title')
        // no two whitespace quantifiers side by side, no [ in alt and no unclosed ( in src: each made matching quadratic on crafted input
        const imageRegex = /!\[([^\[\]]*)\]\(\s*([^\s()]+(?:\([^\s()]*\)[^\s()]*)*)(?:\s+(?:"([^"]*)"|'([^']*)'))?\s*\)/g;

        // HTML embedded media links.
        // stops at the next < or >, and does not need the closing >, so an unclosed tag is not rescanned to the end
        const htmlSrcRegex = /<(?:source|video)\b[^<>]*?\bsrc\s*=\s*(?:"([^"<>]+)"|'([^'<>]+)'|([^\s"'=<>`]+))/gi;

        const byKey = new Map<string, AttachmentMeta>();
        for (const match of markdown.matchAll(imageRegex)) {
          const altRaw = match[1] ?? '';
          const srcRaw = match[2];
          const titleRaw = normalizeAttachmentTitleForDb((match[3] ?? match[4]) ?? null);

          const key = await getKeyFromTrackedUrl(srcRaw);
          if (!key) {
            continue;
          }
          upsertMeta(byKey, key, {
            alt: altRaw,
            title: titleRaw,
          });
        }

        let srcMatch: RegExpExecArray | null;
        while ((srcMatch = htmlSrcRegex.exec(markdown)) !== null) {
          const srcRaw = srcMatch[1] ?? srcMatch[2] ?? srcMatch[3] ?? '';
          const key = await getKeyFromTrackedUrl(srcRaw);
          if (!key) {
            continue;
          }
          upsertMeta(byKey, key, {});
        }

        // links, plain addresses and other tags: the file has to stay, but it can belong to another record, so it gets no attachment record
        try {
          let urlPrefix: string | undefined;
          for (const [url] of markdown.replace(/data:[\w/+.-]+;base64,[\w+/=]*/gi, '').matchAll(/(?:https?:\/)?\/(?:[^\s"<>()[\]`|\\]|\([^\s"<>()]*\))+(?<![.,:;!?*_~'])/gi)) {
            urlPrefix ??= await (this.uploadPlugin as any).getUrlPrefix?.();
            const key = await (this.uploadPlugin as any).getKeyFromUrl?.(url, urlPrefix);
            if (key && !byKey.has(key)) {
              byKey.set(key, { key, alt: null, title: null, onlyMentioned: true });
            }
          }
        } catch (err) {
          console.error('Error looking for linked files', err);
          // nobody knows which files the text still links, so none of them goes
          existingKeys.forEach((key) => byKey.has(key) || byKey.set(key, { key, alt: null, title: null, onlyMentioned: true }));
        }

        return [...byKey.values()];
      }

      const createAttachmentRecords = async (
        adminforth: IAdminForth,
        recordId: any,
        metas: AttachmentMeta[],
        adminUser: AdminUser
      ) => {
        if (!metas.length) {
          return;
        }
        process.env.HEAVY_DEBUG && console.log('📸 Creating attachment records', JSON.stringify(recordId))
        try {
          await Promise.all(metas.map(async (meta) => {
            try {
              // a file of another attachment record gets one here too, so that it stays when that one goes
              if (meta.onlyMentioned && !await adminforth.resource(attachmentsConfig.attachmentResource).count(Filters.EQ(attachmentsConfig.attachmentFieldName, meta.key))) {
                await (this.uploadPlugin as any).markKeyForNotDeletion(meta.key);
                return;
              }
              const recordToCreate: any = {
                [attachmentsConfig.attachmentFieldName]: meta.key,
                [attachmentsConfig.attachmentRecordIdFieldName]: recordId,
                [attachmentsConfig.attachmentResourceIdFieldName]: resourceConfig.resourceId,
              };

              if (attachmentsConfig.attachmentTitleFieldName) {
                recordToCreate[attachmentsConfig.attachmentTitleFieldName] = meta.title;
              }
              if (attachmentsConfig.attachmentAltFieldName) {
                recordToCreate[attachmentsConfig.attachmentAltFieldName] = meta.alt;
              }

              await adminforth.resource(this.attachmentResource.resourceId)
                .asSystem({ adminUser })
                .create(recordToCreate);
            } catch (err) {
              console.error('Error creating record for', meta.key, err);
            }
          }));
        } catch (err) {
          console.error('Error in Promise.all', err);
        }
      }

      const deleteAttachmentRecords = async (
        adminforth: IAdminForth,
        recordId: any,
        keys: string[],
        adminUser: AdminUser
      ) => {
        if (!keys.length) {
          return;
        }
        const attachments = await adminforth.resource(attachmentsConfig.attachmentResource).list([
          Filters.EQ(attachmentsConfig.attachmentRecordIdFieldName, recordId),
          Filters.EQ(attachmentsConfig.attachmentResourceIdFieldName, resourceConfig.resourceId),
          Filters.IN(attachmentsConfig.attachmentFieldName, keys),
        ]);

        await Promise.all(attachments.map(async (a: any) => {
          try {
            await adminforth.resource(this.attachmentResource.resourceId)
              .asSystem({ adminUser, record: a })
              .delete(a[attachmentPkName]);
          } catch (err) {
            console.error('Error deleting attachment record', a[attachmentPkName], err);
          }
        }))
      }

      const updateAttachmentRecordsMetadata = async (
        adminforth: IAdminForth,
        recordId: any,
        metas: AttachmentMeta[],
        adminUser: AdminUser
      ) => {
        if (!metas.length) {
          return;
        }
        if (!attachmentsConfig.attachmentTitleFieldName && !attachmentsConfig.attachmentAltFieldName) {
          return;
        }
        const metaByKey = new Map(metas.map(m => [m.key, m] as const));

        const existingAparts = await adminforth.resource(attachmentsConfig.attachmentResource).list([
          Filters.EQ(attachmentsConfig.attachmentRecordIdFieldName, recordId),
          Filters.EQ(attachmentsConfig.attachmentResourceIdFieldName, resourceConfig.resourceId)
        ]);

        await Promise.all(existingAparts.map(async (a: any) => {
          const key = a[attachmentsConfig.attachmentFieldName];
          const meta = metaByKey.get(key);
          if (!meta) {
            return;
          }

          const patch: any = {};
          if (attachmentsConfig.attachmentTitleFieldName) {
            const field = attachmentsConfig.attachmentTitleFieldName;
            if ((a[field] ?? null) !== (meta.title ?? null)) {
              patch[field] = meta.title;
            }
          }
          if (attachmentsConfig.attachmentAltFieldName) {
            const field = attachmentsConfig.attachmentAltFieldName;
            if ((a[field] ?? null) !== (meta.alt ?? null)) {
              patch[field] = meta.alt;
            }
          }
          if (!Object.keys(patch).length) {
            return;
          }

          await adminforth.resource(this.attachmentResource.resourceId)
            .asSystem({ adminUser, oldRecord: a })
            .update(a[attachmentPkName], patch);
        }));
      }
      
      hooks.create.afterSave.push(async ({ record, adminUser }: { record: any, adminUser: AdminUser }) => {
        // find all s3Paths in the html
        const metas = await getAttachmentMetas(record[this.options.fieldName]);
        const keys = metas.map(m => m.key);
        process.env.HEAVY_DEBUG && console.log('📸 Found attachment keys', keys);
        // create attachment records
        await createAttachmentRecords(
          adminforth, encodeRecordId(resourceConfig, record), metas, adminUser);

        return { ok: true };
      });

      // after edit we need to delete attachments that are not in the html anymore
      // and add new ones
      hooks.edit.afterSave.push(
        async ({ recordId, updates, adminUser }: { recordId: any, updates: any, adminUser: AdminUser }) => {
          process.env.HEAVY_DEBUG && console.log('⚓ Cought hook', recordId, 'updates', updates);
          if (updates[this.options.fieldName] === undefined) {
            // field was not changed, do nothing
            return { ok: true };
          }
          const existingAparts = await adminforth.resource(attachmentsConfig.attachmentResource).list([
            Filters.EQ(attachmentsConfig.attachmentRecordIdFieldName, recordId),
            Filters.EQ(attachmentsConfig.attachmentResourceIdFieldName, resourceConfig.resourceId)
          ]);
          const existingKeys = existingAparts.map((a: any) => a[attachmentsConfig.attachmentFieldName]);

          const metas = await getAttachmentMetas(updates[this.options.fieldName], existingKeys);
          const newKeys = metas.map(m => m.key);

          process.env.HEAVY_DEBUG && console.log('📸 Existing keys (from db)', existingKeys)
          process.env.HEAVY_DEBUG && console.log('📸 Found new keys (from text)', newKeys);

          const existingKeySet = new Set(existingKeys);
          const newKeySet = new Set(newKeys);
          const toDelete = existingKeys.filter(key => !newKeySet.has(key));
          const toAdd = newKeys.filter(key => !existingKeySet.has(key));

          process.env.HEAVY_DEBUG && console.log('📸 Found keys to delete', toDelete)
          process.env.HEAVY_DEBUG && console.log('📸 Found keys to add', toAdd);

          const metasToAdd = metas.filter(m => !existingKeySet.has(m.key));
          await Promise.all([
            deleteAttachmentRecords(adminforth, recordId, toDelete, adminUser),
            createAttachmentRecords(adminforth, recordId, metasToAdd, adminUser)
          ]);

          // Keep alt/title in sync for existing attachments too
          await updateAttachmentRecordsMetadata(adminforth, recordId, metas, adminUser);

          return { ok: true };

        }
      );

      // after delete we need to delete all attachments
      hooks.delete.afterSave.push(
        async ({ record, adminUser }: { record: any, adminUser: AdminUser }) => {
          const existingAparts = await adminforth.resource(attachmentsConfig.attachmentResource).list(
            [
              Filters.EQ(attachmentsConfig.attachmentRecordIdFieldName, encodeRecordId(resourceConfig, record)),
              Filters.EQ(attachmentsConfig.attachmentResourceIdFieldName, resourceConfig.resourceId)
            ]
          );
          const existingKeys = existingAparts.map((a: any) => a[attachmentsConfig.attachmentFieldName]);
          process.env.HEAVY_DEBUG && console.log('📸 Found keys to delete', existingKeys);
          await deleteAttachmentRecords(adminforth, encodeRecordId(resourceConfig, record), existingKeys, adminUser);

          return { ok: true };
        }
      );
    }
  }
}
