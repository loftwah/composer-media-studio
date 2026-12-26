# Check a shot before paying for a take

Open a song plan in Assemble. Write the story in **Treatment**. Put only persistent details such as palette or film stock in **Shared look**. Keep an approaching storm in the shot where it starts. Use **Save as a new cut** before changing an edit you want to keep.

1. Write a direction and select a reference still. For a character already on screen, choose a staged opening frame. An empty location plate can work for an entrance.
2. Open **Stage this shot and check the request**. Inspect the image at full size. Check the side of a window, costume, scale and props. A private problem note belongs to this shot. The scene numbers below an image show where else it appears in this plan.
3. Add planning images if helpful. Their role and checksum travel in the private project archive. The model sees just the selected starting frame and the compiled prompt. Frame type, problem notes, treatment and unselected pictures stay out. Camera and lens terms are prompt text.
4. Save the plan. Pick a model and **Check saved request**. Inspect the prompt, duration, image fingerprint, endpoint and provider settings. The preview identifies the image by asset ID and SHA-256 in place of its data URL. It reads the saved file without making a paid call.
5. **Prepare a take** opens Create. Check the estimate there. Changing the prompt or image makes a separate request. A linked attempt records the plan revision, shot ID, input checksum and actual settings. A retry with the same request ID returns the original admission. If the plan changed, reopen it first.

An agent with project read access can use `studio_list_song_plans` and `studio_preview_shot_input` with projectId, planId, expectedRevision, sceneId and model. Edit access permits `studio_update_song_plan` with the complete timeline. Keep the other scenes unchanged. Omit look or shot to retain saved values. Set look to an empty string or shot to null to clear it. Image roles describe intended use. They do not grant permission to reuse an image.

One plan covers two to six shots. Break longer work into sections. A private project archive keeps the selected takes, shot IDs, source fingerprints and planning references. On restore, project and asset IDs change. The existing text-only song-plan pack remains suitable for timing and directions. It omits shot staging and media links.

For a linked video request, pass the preview's planId, sceneId and revision in the optional `shot` field of `studio_generate`. Copy the model, prompt, image asset ID and duration as the ordinary generation settings. The existing grant, project budget, charge confirmation and idempotency rules apply. A preview does not authorize generation.
