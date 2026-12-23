# Publish small, versioned transfers of the encrypted workbook alongside the original.
require "digest"
require "base64"
require "fileutils"

module WorkbookParts
  SOURCE = "assets/mk-practice/mk-quest-workbooks-grades-3-4.bin".freeze
  SIZE = 768 * 1024
end

Jekyll::Hooks.register :site, :post_read do |site|
  source = site.in_source_dir(WorkbookParts::SOURCE)
  if File.file?(source)
    site.config["workbook_parts"] = {
      "path" => "/" + WorkbookParts::SOURCE,
      "root" => "/assets/mk-practice/parts/" + Digest::SHA256.file(source).hexdigest,
      "bytes" => File.size(source),
      "size" => WorkbookParts::SIZE
    }
  end
end

Jekyll::Hooks.register :site, :post_write do |site|
  info = site.config["workbook_parts"]
  if info
    dir = site.in_dest_dir(info["root"].delete_prefix("/"))
    FileUtils.mkdir_p(dir)
    File.open(site.in_source_dir(WorkbookParts::SOURCE), "rb") do |io|
      index = 0
      while (chunk = io.read(WorkbookParts::SIZE))
        File.binwrite(File.join(dir, "#{index}.txt"), Base64.strict_encode64(chunk))
        index += 1
      end
      Jekyll.logger.info "Workbook:", "published #{index} encrypted parts"
    end
  end
end
